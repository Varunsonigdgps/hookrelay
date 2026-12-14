"""Database tables.

source      -> a system that sends us webhooks (e.g. "razorpay"), with the secret it signs with
subscriber  -> a URL that wants to receive the webhooks of one source
event       -> one webhook we received (stored exactly once per source + event id)
delivery    -> one attempt-tracked delivery of an event to a subscriber
"""
from datetime import datetime

from sqlalchemy import (
    Boolean, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base, utcnow


class DeliveryStatus:
    PENDING = "pending"          # waiting in the queue or for its next retry
    IN_PROGRESS = "in_progress"  # claimed by a worker (lease held until locked_until)
    SUCCEEDED = "succeeded"
    DEAD = "dead"                # gave up after max_attempts: the dead-letter queue
    CANCELLED = "cancelled"      # subscriber was disabled

    ALL = (PENDING, IN_PROGRESS, SUCCEEDED, DEAD, CANCELLED)


class Source(Base):
    __tablename__ = "sources"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    secret: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    subscribers: Mapped[list["Subscriber"]] = relationship(back_populates="source")


class Subscriber(Base):
    __tablename__ = "subscribers"

    id: Mapped[int] = mapped_column(primary_key=True)
    source_id: Mapped[int] = mapped_column(ForeignKey("sources.id"), index=True)
    url: Mapped[str] = mapped_column(String(2048))
    secret: Mapped[str] = mapped_column(String(128))  # we sign outgoing requests with this
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    rate_limit_per_sec: Mapped[float] = mapped_column(Float, default=10.0)
    burst: Mapped[int] = mapped_column(Integer, default=20)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    source: Mapped[Source] = relationship(back_populates="subscribers")


class Event(Base):
    __tablename__ = "events"
    # Idempotency: the same event id from the same source can only be stored once.
    __table_args__ = (UniqueConstraint("source_id", "external_id", name="uq_event_source_external"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    source_id: Mapped[int] = mapped_column(ForeignKey("sources.id"), index=True)
    external_id: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(255), default="application/json")
    body: Mapped[str] = mapped_column(Text)
    received_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)

    source: Mapped[Source] = relationship()
    deliveries: Mapped[list["Delivery"]] = relationship(back_populates="event", order_by="Delivery.id")


class Delivery(Base):
    __tablename__ = "deliveries"
    __table_args__ = (Index("ix_deliveries_status_next", "status", "next_attempt_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    event_id: Mapped[int] = mapped_column(ForeignKey("events.id"), index=True)
    subscriber_id: Mapped[int] = mapped_column(ForeignKey("subscribers.id"), index=True)
    status: Mapped[str] = mapped_column(String(16), default=DeliveryStatus.PENDING)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    next_attempt_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_status_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    latency_ms: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

    event: Mapped[Event] = relationship(back_populates="deliveries")
    subscriber: Mapped[Subscriber] = relationship()
