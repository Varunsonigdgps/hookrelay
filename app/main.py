"""HookRelay HTTP API. Run with:  uvicorn app.main:app"""
import hashlib
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from . import queue
from .db import get_db, init_db, utcnow
from .models import Delivery, DeliveryStatus, Event, Source, Subscriber
from .schemas import (
    DeliveryOut, EventDetail, EventOut, IngestResult, ReplayResult, SourceCreate, SourceCreated,
    SourceOut, SubscriberCreate, SubscriberCreated, SubscriberOut, SubscriberUpdate,
)
from .security import new_secret, require_admin, verify

MAX_BODY_BYTES = 1_000_000
log = logging.getLogger("hookrelay.api")


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(title="HookRelay", version="1.0.0",
              description="Reliable webhook ingestion and delivery.", lifespan=lifespan)
admin = [Depends(require_admin)]

# The React dashboard (frontend/), built into frontend/dist, is served at /ui.
UI_DIR = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if UI_DIR.is_dir():
    app.mount("/ui", StaticFiles(directory=UI_DIR, html=True), name="ui")


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse("/ui/" if UI_DIR.is_dir() else "/docs")


# ---------------------------------------------------------------- health
@app.get("/health", tags=["ops"])
def health(db: Session = Depends(get_db)):
    db.execute(select(1))
    queue.get_redis().ping()
    return {"status": "ok"}


# ---------------------------------------------------------------- ingest (public, HMAC-protected)
async def raw_body(request: Request) -> bytes:
    return await request.body()


# A plain `def` endpoint runs in FastAPI's thread pool, so the blocking database calls below
# don't stall the event loop. The raw body is read by the async dependency above.
@app.post("/hooks/{source_name}", response_model=IngestResult, status_code=202, tags=["ingest"])
def ingest(
    source_name: str,
    request: Request,
    response: Response,
    body: bytes = Depends(raw_body),
    x_signature: str | None = Header(default=None),
    x_event_id: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    """Receive a webhook. The sender signs the raw body: X-Signature: sha256=HMAC(secret, body).

    We store it, fan it out to every active subscriber, and return 202 straight away.
    Sending happens in the worker, so a slow subscriber never slows the sender down.
    """
    if len(body) > MAX_BODY_BYTES:
        raise HTTPException(413, "payload too large")

    source = db.scalar(select(Source).where(Source.name == source_name))
    if source is None:
        raise HTTPException(404, "unknown source")
    if not verify(source.secret, body, x_signature):
        raise HTTPException(401, "invalid signature")
    try:
        text = body.decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(400, "body must be UTF-8")

    # Idempotency key: the sender's event id, or a hash of the body if it doesn't send one.
    external_id = x_event_id or "sha256:" + hashlib.sha256(body).hexdigest()

    event = Event(source_id=source.id, external_id=external_id, body=text,
                  content_type=request.headers.get("content-type", "application/json"))
    db.add(event)
    try:
        db.flush()  # the unique constraint fires here if we've seen this event before
    except IntegrityError:
        db.rollback()
        existing = db.scalar(select(Event).where(Event.source_id == source.id, Event.external_id == external_id))
        response.status_code = 200
        return IngestResult(status="duplicate", event_id=existing.id, deliveries=0)

    subscribers = db.scalars(select(Subscriber).where(Subscriber.source_id == source.id, Subscriber.active)).all()
    deliveries = [Delivery(event_id=event.id, subscriber_id=s.id) for s in subscribers]
    db.add_all(deliveries)
    db.commit()

    # Queue only after commit, so a worker never sees an id that isn't in the database yet.
    # If Redis is down at this moment the rows stay pending and the reaper queues them later.
    try:
        queue.enqueue(*[d.id for d in deliveries])
    except Exception:
        log.exception("could not enqueue event %s; the reaper will pick it up", event.id)
    return IngestResult(status="accepted", event_id=event.id, deliveries=len(deliveries))


# ---------------------------------------------------------------- sources
@app.post("/sources", response_model=SourceCreated, status_code=201, dependencies=admin, tags=["admin"])
def create_source(body: SourceCreate, db: Session = Depends(get_db)):
    source = Source(name=body.name, secret=new_secret())
    db.add(source)
    try:
        db.commit()
    except IntegrityError:
        raise HTTPException(409, "source already exists")
    return SourceCreated(id=source.id, name=source.name, created_at=source.created_at, secret=source.secret)


@app.get("/sources", response_model=list[SourceOut], dependencies=admin, tags=["admin"])
def list_sources(db: Session = Depends(get_db)):
    return db.scalars(select(Source).order_by(Source.id)).all()


# ---------------------------------------------------------------- subscribers
@app.post("/subscribers", response_model=SubscriberCreated, status_code=201, dependencies=admin, tags=["admin"])
def create_subscriber(body: SubscriberCreate, db: Session = Depends(get_db)):
    source = db.scalar(select(Source).where(Source.name == body.source))
    if source is None:
        raise HTTPException(404, "unknown source")
    sub = Subscriber(source_id=source.id, url=str(body.url), secret=new_secret(),
                     rate_limit_per_sec=body.rate_limit_per_sec, burst=body.burst)
    db.add(sub)
    db.commit()
    return SubscriberCreated.model_validate(sub, from_attributes=True)


@app.get("/subscribers", response_model=list[SubscriberOut], dependencies=admin, tags=["admin"])
def list_subscribers(db: Session = Depends(get_db)):
    return db.scalars(select(Subscriber).order_by(Subscriber.id)).all()


@app.patch("/subscribers/{subscriber_id}", response_model=SubscriberOut, dependencies=admin, tags=["admin"])
def update_subscriber(subscriber_id: int, body: SubscriberUpdate, db: Session = Depends(get_db)):
    sub = db.get(Subscriber, subscriber_id)
    if sub is None:
        raise HTTPException(404, "subscriber not found")
    for field, value in body.model_dump(exclude_none=True).items():
        setattr(sub, field, value)
    db.commit()
    return sub


# ---------------------------------------------------------------- events, replay, dead-letter queue
@app.get("/events", response_model=list[EventOut], dependencies=admin, tags=["admin"])
def list_events(limit: int = Query(50, ge=1, le=500), db: Session = Depends(get_db)):
    return db.scalars(select(Event).order_by(Event.id.desc()).limit(limit)).all()


@app.get("/events/{event_id}", response_model=EventDetail, dependencies=admin, tags=["admin"])
def get_event(event_id: int, db: Session = Depends(get_db)):
    event = db.scalar(select(Event).where(Event.id == event_id).options(selectinload(Event.deliveries)))
    if event is None:
        raise HTTPException(404, "event not found")
    return event


@app.post("/events/{event_id}/replay", response_model=ReplayResult, dependencies=admin, tags=["admin"])
def replay_event(event_id: int, subscriber_id: int | None = None, db: Session = Depends(get_db)):
    """Send a stored event again: to every active subscriber, or just one."""
    event = db.get(Event, event_id)
    if event is None:
        raise HTTPException(404, "event not found")
    query = select(Subscriber).where(Subscriber.source_id == event.source_id, Subscriber.active)
    if subscriber_id is not None:
        query = query.where(Subscriber.id == subscriber_id)
    subs = db.scalars(query).all()
    if not subs:
        raise HTTPException(404, "no active subscriber to replay to")
    deliveries = [Delivery(event_id=event.id, subscriber_id=s.id) for s in subs]
    db.add_all(deliveries)
    db.commit()
    queue.enqueue(*[d.id for d in deliveries])
    return ReplayResult(event_id=event.id, delivery_ids=[d.id for d in deliveries])


@app.get("/deliveries", response_model=list[DeliveryOut], dependencies=admin, tags=["admin"])
def list_deliveries(status: str | None = Query(None, description="e.g. dead for the dead-letter queue"),
                    subscriber_id: int | None = None,
                    limit: int = Query(50, ge=1, le=500), db: Session = Depends(get_db)):
    if status is not None and status not in DeliveryStatus.ALL:
        raise HTTPException(422, f"status must be one of {DeliveryStatus.ALL}")
    query = select(Delivery).order_by(Delivery.id.desc()).limit(limit)
    if status:
        query = query.where(Delivery.status == status)
    if subscriber_id is not None:
        query = query.where(Delivery.subscriber_id == subscriber_id)
    return db.scalars(query).all()


@app.post("/deliveries/{delivery_id}/retry", response_model=DeliveryOut, dependencies=admin, tags=["admin"])
def retry_dead(delivery_id: int, db: Session = Depends(get_db)):
    """Take a delivery out of the dead-letter queue and try it again with a fresh attempt count."""
    d = db.get(Delivery, delivery_id)
    if d is None:
        raise HTTPException(404, "delivery not found")
    if d.status != DeliveryStatus.DEAD:
        raise HTTPException(409, "only dead deliveries can be retried")
    d.status, d.attempts, d.next_attempt_at, d.last_error = DeliveryStatus.PENDING, 0, utcnow(), None
    db.commit()
    queue.enqueue(d.id)
    return d


# ---------------------------------------------------------------- metrics
@app.get("/metrics", dependencies=admin, tags=["ops"])
def metrics(db: Session = Depends(get_db)):
    by_status = dict(db.execute(select(Delivery.status, func.count()).group_by(Delivery.status)).all())
    avg_latency = db.scalar(
        select(func.avg(Delivery.latency_ms)).where(Delivery.status == DeliveryStatus.SUCCEEDED)
    )
    return {
        "events_total": db.scalar(select(func.count()).select_from(Event)),
        "deliveries": {s: by_status.get(s, 0) for s in DeliveryStatus.ALL},
        "avg_delivery_latency_ms": round(avg_latency, 2) if avg_latency is not None else None,
        "queue": queue.depth(),
    }
