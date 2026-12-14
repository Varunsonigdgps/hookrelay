"""A fake webhook receiver for demos and load tests.

- Verifies X-HookRelay-Signature once it knows the subscriber secret (POST /_config).
- Fails a FAIL_RATE share of requests with HTTP 500, so HookRelay has to retry.
- De-duplicates on X-HookRelay-Event-Id, the way a real receiver should, and reports counts on GET /stats.

Run:  uvicorn scripts.mock_subscriber:app --port 9000
"""
import hashlib
import hmac
import os
import random
import threading
import time

from fastapi import FastAPI, Header, HTTPException, Request

app = FastAPI(title="HookRelay mock subscriber")

FAIL_RATE = float(os.getenv("FAIL_RATE", "0"))
_state = {"secret": os.getenv("SUBSCRIBER_SECRET"), "fail_rate": FAIL_RATE}
_lock = threading.Lock()
_stats = {"requests": 0, "failed_on_purpose": 0, "bad_signature": 0, "duplicates": 0}
_seen: set[str] = set()


@app.post("/_config")
def configure(cfg: dict):
    if "secret" in cfg:
        _state["secret"] = cfg["secret"]
    if "fail_rate" in cfg:
        _state["fail_rate"] = float(cfg["fail_rate"])
    return _state | {"secret": "***" if _state["secret"] else None}


@app.post("/_reset")
def reset():
    with _lock:
        _seen.clear()
        for k in _stats:
            _stats[k] = 0
    return {"ok": True}


@app.post("/hook")
async def hook(
    request: Request,
    x_hookrelay_signature: str | None = Header(default=None),
    x_hookrelay_timestamp: str | None = Header(default=None),
    x_hookrelay_event_id: str | None = Header(default=None),
):
    body = await request.body()
    with _lock:
        _stats["requests"] += 1

    secret = _state["secret"]
    if secret:
        expected = "sha256=" + hmac.new(secret.encode(), f"{x_hookrelay_timestamp}.".encode() + body,
                                        hashlib.sha256).hexdigest()
        too_old = abs(time.time() - int(x_hookrelay_timestamp or 0)) > 300
        if too_old or not hmac.compare_digest(expected, x_hookrelay_signature or ""):
            with _lock:
                _stats["bad_signature"] += 1
            raise HTTPException(401, "bad signature")

    if random.random() < _state["fail_rate"]:
        with _lock:
            _stats["failed_on_purpose"] += 1
        raise HTTPException(500, "simulated failure")

    with _lock:
        if x_hookrelay_event_id in _seen:
            _stats["duplicates"] += 1
        else:
            _seen.add(x_hookrelay_event_id)
    return {"ok": True}


@app.get("/stats")
def stats():
    with _lock:
        return _stats | {"unique_events_received": len(_seen)}
