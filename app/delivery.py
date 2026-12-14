"""Delivering one event to one subscriber: claim, rate-limit, send, then record the result."""
import logging
import random
import time
from datetime import timedelta

import httpx
from sqlalchemy import select, update

from . import queue
from .config import settings
from .db import session_scope, utcnow
from .models import Delivery, DeliveryStatus, Event, Subscriber
from .security import outgoing_signature

log = logging.getLogger("hookrelay.delivery")

RATE_LIMIT_RECHECK_SECONDS = 0.25


def backoff_delay(attempt: int) -> float:
    """Exponential backoff with jitter: about 1s, 2s, 4s, 8s ... capped at backoff_max_seconds.

    The jitter spreads retries out, so a subscriber that comes back up isn't hit by every
    queued retry in the same instant.
    """
    delay = min(settings.backoff_max_seconds, settings.backoff_base_seconds * (2 ** (attempt - 1)))
    return delay * random.uniform(0.8, 1.2)


def claim(db, delivery_id: int) -> bool:
    """Atomically take a lease on a pending delivery.

    The UPDATE only succeeds if the row is still pending, so if the same id was queued
    twice (after a replay or a reaper re-queue) only one worker gets it.
    """
    now = utcnow()
    result = db.execute(
        update(Delivery)
        .where(Delivery.id == delivery_id, Delivery.status == DeliveryStatus.PENDING)
        .values(status=DeliveryStatus.IN_PROGRESS, locked_until=now + timedelta(seconds=settings.lease_seconds))
    )
    db.commit()
    return result.rowcount == 1


def process(delivery_id: int, http: httpx.Client) -> str:
    """Handle one delivery id popped from the queue. Returns the resulting status (for logs and tests)."""
    with session_scope() as db:
        if not claim(db, delivery_id):
            return "skipped"  # already handled, or another worker holds it

        delivery = db.get(Delivery, delivery_id)
        subscriber: Subscriber = delivery.subscriber
        event: Event = delivery.event

        if not subscriber.active:
            delivery.status = DeliveryStatus.CANCELLED
            delivery.locked_until = None
            return delivery.status

        # Rate limit: no token means we put it back without counting an attempt.
        if not queue.take_token(subscriber.id, subscriber.rate_limit_per_sec, subscriber.burst):
            delivery.status = DeliveryStatus.PENDING
            delivery.locked_until = None
            delivery.next_attempt_at = utcnow() + timedelta(seconds=RATE_LIMIT_RECHECK_SECONDS)
            db.commit()
            queue.schedule_retry(delivery.id, RATE_LIMIT_RECHECK_SECONDS)
            return "rate_limited"

        body = event.body.encode()
        ts = int(time.time())
        headers = {
            "Content-Type": event.content_type,
            "User-Agent": "HookRelay/1.0",
            "X-HookRelay-Event-Id": str(event.id),
            "X-HookRelay-Source-Event-Id": event.external_id,
            "X-HookRelay-Delivery-Id": str(delivery.id),
            "X-HookRelay-Attempt": str(delivery.attempts + 1),
            "X-HookRelay-Timestamp": str(ts),
            "X-HookRelay-Signature": outgoing_signature(subscriber.secret, ts, body),
        }

        started = time.perf_counter()
        status_code, error = None, None
        try:
            resp = http.post(subscriber.url, content=body, headers=headers,
                             timeout=settings.delivery_timeout_seconds)
            status_code = resp.status_code
            if not 200 <= status_code < 300:
                error = f"HTTP {status_code}: {resp.text[:200]}"
        except httpx.HTTPError as exc:
            error = f"{type(exc).__name__}: {exc}"[:500]
        latency_ms = (time.perf_counter() - started) * 1000

        delivery.attempts += 1
        delivery.last_status_code = status_code
        delivery.latency_ms = round(latency_ms, 2)
        delivery.locked_until = None

        if error is None:
            delivery.status = DeliveryStatus.SUCCEEDED
            delivery.delivered_at = utcnow()
            delivery.last_error = None
            return delivery.status

        delivery.last_error = error
        if delivery.attempts >= settings.max_attempts:
            delivery.status = DeliveryStatus.DEAD
            log.warning("delivery %s moved to dead-letter queue after %s attempts: %s",
                        delivery.id, delivery.attempts, error)
            return delivery.status

        delay = backoff_delay(delivery.attempts)
        delivery.status = DeliveryStatus.PENDING
        delivery.next_attempt_at = utcnow() + timedelta(seconds=delay)
        db.commit()
        queue.schedule_retry(delivery.id, delay)
        return "retry_scheduled"


def reap() -> int:
    """Recover work that was lost because a worker crashed or Redis lost data.

    1. in_progress deliveries whose lease expired: the worker died mid-send, so make them pending again.
    2. pending deliveries that were due long ago but never processed: their queue entry was lost.
    Both are re-queued. Deliveries are at-least-once, and receivers de-duplicate on X-HookRelay-Event-Id.
    """
    now = utcnow()
    with session_scope() as db:
        expired = db.execute(
            update(Delivery)
            .where(Delivery.status == DeliveryStatus.IN_PROGRESS, Delivery.locked_until < now)
            .values(status=DeliveryStatus.PENDING, locked_until=None, next_attempt_at=now)
            .returning(Delivery.id)
        ).scalars().all()

        stuck_before = now - timedelta(seconds=settings.stuck_pending_seconds)
        stuck = db.execute(
            select(Delivery.id).where(
                Delivery.status == DeliveryStatus.PENDING,
                Delivery.next_attempt_at < stuck_before,
            ).limit(1000)
        ).scalars().all()

    ids = list(dict.fromkeys([*expired, *stuck]))
    if ids:
        queue.enqueue(*ids)
        log.info("reaper re-queued %d deliveries (%d expired leases)", len(ids), len(expired))
    return len(ids)
