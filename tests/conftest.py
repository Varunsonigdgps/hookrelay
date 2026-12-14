"""Tests run against SQLite and an in-memory fake Redis, so no services are needed."""
import os
import tempfile

_db_file = os.path.join(tempfile.mkdtemp(), "test.db")
os.environ["DATABASE_URL"] = f"sqlite:///{_db_file}"
os.environ["ADMIN_API_KEY"] = "test-key"
os.environ["MAX_ATTEMPTS"] = "3"

import fakeredis  # noqa: E402
import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import queue  # noqa: E402
from app.db import Base, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.security import sign  # noqa: E402

ADMIN = {"X-API-Key": "test-key"}


@pytest.fixture(autouse=True)
def fresh_state():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    queue.set_redis(fakeredis.FakeRedis(decode_responses=True))
    yield


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture
def setup_source(client):
    """Creates source 'shop' with one subscriber. Returns (source_secret, subscriber)."""
    src = client.post("/sources", json={"name": "shop"}, headers=ADMIN).json()
    sub = client.post("/subscribers", json={"source": "shop", "url": "http://receiver.test/hook"},
                      headers=ADMIN).json()
    return src["secret"], sub


def send(client, secret, body: bytes, event_id: str | None = None):
    headers = {"X-Signature": sign(secret, body), "Content-Type": "application/json"}
    if event_id:
        headers["X-Event-Id"] = event_id
    return client.post("/hooks/shop", content=body, headers=headers)


def mock_http(status_code: int = 200, calls: list | None = None):
    def handler(request: httpx.Request):
        if calls is not None:
            calls.append(request)
        return httpx.Response(status_code, text="ok" if status_code < 300 else "boom")
    return httpx.Client(transport=httpx.MockTransport(handler))
