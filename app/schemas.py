"""Request and response bodies for the API."""
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, HttpUrl


class SourceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=64, pattern=r"^[a-z0-9_-]+$")


class SourceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    created_at: datetime


class SourceCreated(SourceOut):
    secret: str  # shown once; the sender signs webhooks with it


class SubscriberCreate(BaseModel):
    source: str
    url: HttpUrl
    rate_limit_per_sec: float = Field(default=10.0, gt=0, le=10_000)
    burst: int = Field(default=20, ge=1, le=100_000)


class SubscriberUpdate(BaseModel):
    active: bool | None = None
    rate_limit_per_sec: float | None = Field(default=None, gt=0, le=10_000)
    burst: int | None = Field(default=None, ge=1, le=100_000)


class SubscriberOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    source_id: int
    url: str
    active: bool
    rate_limit_per_sec: float
    burst: int
    created_at: datetime


class SubscriberCreated(SubscriberOut):
    secret: str  # the subscriber verifies X-HookRelay-Signature with it


class DeliveryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    event_id: int
    subscriber_id: int
    status: str
    attempts: int
    next_attempt_at: datetime
    last_status_code: int | None
    last_error: str | None
    latency_ms: float | None
    created_at: datetime
    delivered_at: datetime | None


class EventOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    source_id: int
    external_id: str
    content_type: str
    received_at: datetime


class EventDetail(EventOut):
    body: str
    deliveries: list[DeliveryOut]


class IngestResult(BaseModel):
    status: str  # "accepted" or "duplicate"
    event_id: int
    deliveries: int


class ReplayResult(BaseModel):
    event_id: int
    delivery_ids: list[int]
