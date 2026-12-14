from datetime import timedelta

from app import queue
from app.db import SessionLocal, utcnow
from app.delivery import backoff_delay, process, reap
from app.models import Delivery, DeliveryStatus
from app.security import outgoing_signature
from tests.conftest import ADMIN, mock_http, send


def _ingest_one(client, setup_source, event_id="evt_1"):
    secret, sub = setup_source
    send(client, secret, b'{"order": 42}', event_id=event_id)
    return queue.pop(timeout=0), sub


def _get(delivery_id) -> Delivery:
    with SessionLocal() as db:
        return db.get(Delivery, delivery_id)


def test_successful_delivery_is_signed(client, setup_source):
    delivery_id, sub = _ingest_one(client, setup_source)
    calls = []
    assert process(delivery_id, mock_http(200, calls)) == DeliveryStatus.SUCCEEDED

    req = calls[0]
    ts = int(req.headers["X-HookRelay-Timestamp"])
    assert req.headers["X-HookRelay-Signature"] == outgoing_signature(sub["secret"], ts, req.content)
    assert req.headers["X-HookRelay-Source-Event-Id"] == "evt_1"
    d = _get(delivery_id)
    assert d.status == DeliveryStatus.SUCCEEDED and d.attempts == 1 and d.delivered_at is not None


def test_failure_schedules_retry_with_backoff(client, setup_source):
    delivery_id, _ = _ingest_one(client, setup_source)
    assert process(delivery_id, mock_http(500)) == "retry_scheduled"
    d = _get(delivery_id)
    assert d.status == DeliveryStatus.PENDING and d.attempts == 1
    assert "HTTP 500" in d.last_error
    assert queue.depth()["scheduled_retries"] == 1


def test_retries_end_in_dead_letter_queue(client, setup_source):
    delivery_id, _ = _ingest_one(client, setup_source)
    for _ in range(3):  # MAX_ATTEMPTS=3 in tests
        result = process(delivery_id, mock_http(503))
    assert result == DeliveryStatus.DEAD
    dead = client.get("/deliveries?status=dead", headers=ADMIN).json()
    assert [d["id"] for d in dead] == [delivery_id]

    # take it out of the DLQ and succeed this time
    assert client.post(f"/deliveries/{delivery_id}/retry", headers=ADMIN).status_code == 200
    assert process(queue.pop(timeout=0), mock_http(200)) == DeliveryStatus.SUCCEEDED


def test_same_delivery_is_never_processed_twice(client, setup_source):
    delivery_id, _ = _ingest_one(client, setup_source)
    calls = []
    process(delivery_id, mock_http(200, calls))
    assert process(delivery_id, mock_http(200, calls)) == "skipped"
    assert len(calls) == 1


def test_backoff_grows_exponentially():
    delays = [backoff_delay(n) for n in range(1, 6)]
    for a, b in zip(delays, delays[1:]):
        assert b > a
    assert backoff_delay(50) <= 300 * 1.2


def test_due_retries_move_back_to_queue(client, setup_source):
    queue.schedule_retry(99, -1)       # already due
    queue.schedule_retry(100, 3600)    # not yet
    assert queue.move_due_retries() == 1
    assert queue.pop(timeout=0) == 99


def test_rate_limit_puts_delivery_back_without_counting_attempt(client, setup_source):
    secret, sub = setup_source
    client.patch(f"/subscribers/{sub['id']}", json={"rate_limit_per_sec": 0.001, "burst": 1}, headers=ADMIN)
    send(client, secret, b'{"a":1}', event_id="a")
    send(client, secret, b'{"b":2}', event_id="b")
    first, second = queue.pop(timeout=0), queue.pop(timeout=0)
    assert process(first, mock_http(200)) == DeliveryStatus.SUCCEEDED
    assert process(second, mock_http(200)) == "rate_limited"
    assert _get(second).attempts == 0
    assert _get(second).status == DeliveryStatus.PENDING


def test_reaper_recovers_crashed_worker(client, setup_source):
    delivery_id, _ = _ingest_one(client, setup_source)
    # Simulate a worker that claimed the delivery and then died: lease already expired.
    with SessionLocal() as db:
        d = db.get(Delivery, delivery_id)
        d.status = DeliveryStatus.IN_PROGRESS
        d.locked_until = utcnow() - timedelta(seconds=1)
        db.commit()
    assert reap() == 1
    assert queue.pop(timeout=0) == delivery_id
    assert process(delivery_id, mock_http(200)) == DeliveryStatus.SUCCEEDED


def test_reaper_requeues_lost_pending_delivery(client, setup_source):
    delivery_id, _ = _ingest_one(client, setup_source)   # popped, i.e. lost from Redis
    with SessionLocal() as db:
        db.get(Delivery, delivery_id).next_attempt_at = utcnow() - timedelta(minutes=5)
        db.commit()
    assert reap() == 1
    assert queue.pop(timeout=0) == delivery_id


def test_replay_creates_new_delivery(client, setup_source):
    delivery_id, _ = _ingest_one(client, setup_source)
    process(delivery_id, mock_http(200))
    event_id = _get(delivery_id).event_id
    r = client.post(f"/events/{event_id}/replay", headers=ADMIN)
    assert r.status_code == 200
    new_id = r.json()["delivery_ids"][0]
    assert new_id != delivery_id
    assert process(queue.pop(timeout=0), mock_http(200)) == DeliveryStatus.SUCCEEDED


def test_disabled_subscriber_is_cancelled(client, setup_source):
    delivery_id, sub = _ingest_one(client, setup_source)
    client.patch(f"/subscribers/{sub['id']}", json={"active": False}, headers=ADMIN)
    assert process(delivery_id, mock_http(200)) == DeliveryStatus.CANCELLED


def test_metrics(client, setup_source):
    delivery_id, _ = _ingest_one(client, setup_source)
    process(delivery_id, mock_http(200))
    m = client.get("/metrics", headers=ADMIN).json()
    assert m["events_total"] == 1
    assert m["deliveries"]["succeeded"] == 1
    assert m["avg_delivery_latency_ms"] is not None
