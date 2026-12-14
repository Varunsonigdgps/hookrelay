# HookRelay: Reliable Webhook Delivery Service

[![tests](https://github.com/Varunsonigdgps/hookrelay/actions/workflows/tests.yml/badge.svg)](https://github.com/Varunsonigdgps/hookrelay/actions)

Payment gateways, Git hosts and SaaS tools tell your app about events by sending **webhooks**. If your app is down,
slow or deploying at that moment, the event is often lost. **HookRelay** sits in between: it accepts webhooks
instantly, stores them durably, and delivers them to one or more subscribers with retries, rate limiting and
replay.

**Stack:** Python · FastAPI · PostgreSQL · Redis · React · TypeScript · Docker Compose

## Features

| Feature | How it works |
|---|---|
| **Signed ingestion** | Senders sign the raw body with HMAC-SHA256 (`X-Signature`). Checked in constant time; anything unsigned is rejected with 401. |
| **Idempotency** | A unique `(source, event id)` constraint in PostgreSQL. A re-sent webhook is stored once and returns `200 duplicate`. With no `X-Event-Id`, the body's SHA-256 hash is used instead. |
| **Fast acknowledgement** | The API only stores the event and queues it, then returns `202`. Sending happens in separate workers, so a slow subscriber never slows the sender. |
| **Fan-out** | One event goes to every active subscriber of its source, each with its own delivery record. |
| **Retries with exponential backoff** | Failed deliveries retry at about 1s, 2s, 4s, 8s… with jitter, using a Redis sorted set scored by due time. |
| **Dead-letter queue** | After `MAX_ATTEMPTS` failures, a delivery is marked `dead`. List it with `GET /deliveries?status=dead` and resend it with `POST /deliveries/{id}/retry`. |
| **Replay** | `POST /events/{id}/replay` sends any stored event again. |
| **Per-subscriber rate limiting** | A token bucket implemented as a Redis Lua script, so it stays atomic across many workers. |
| **Crash safety** | Workers take a time-limited *lease* on a delivery. If a worker dies mid-send, a reaper re-queues the delivery once the lease expires. |
| **Signed delivery** | Outgoing requests carry `X-HookRelay-Signature = HMAC(subscriber_secret, "timestamp.body")`, so receivers can verify them and reject old replays. |
| **Metrics** | `GET /metrics` reports event and delivery counts by status, average delivery latency and queue depth. |

## Dashboard

A React + TypeScript dashboard is served by the API at **http://localhost:8000/ui** (sign in with `ADMIN_API_KEY`).

- **Overview:** live counts of events, deliveries by status, dead letters, queue depth and average delivery time (refreshes every 3 s)
- **Events:** every received webhook with its payload and per-subscriber delivery attempts and errors; one-click **replay**
- **Dead letters:** deliveries that failed every retry, with the last error; **retry** one or all
- **Sources & subscribers:** create sources (shows the signing secret once), add subscribers, set rate limits, pause/resume
- **Send test webhook:** signs a payload with HMAC-SHA256 in the browser (Web Crypto API) and posts it, to see acceptance, duplicate detection and signature rejection

![Dashboard overview](docs/dashboard-overview.png)
![Event detail with replay](docs/dashboard-events.png)

## Architecture

```mermaid
flowchart LR
    S[Sender<br/>e.g. payment gateway] -- signed POST /hooks/source --> API[FastAPI API]
    API -- 1. store event + deliveries --> PG[(PostgreSQL<br/>source of truth)]
    API -- 2. push delivery ids --> RQ[[Redis list<br/>hookrelay:queue]]
    API -- 3. 202 Accepted --> S
    RQ --> W1[Worker] & W2[Worker]
    W1 & W2 -- claim lease / save result --> PG
    W1 & W2 -- signed POST --> SUB[Subscribers]
    W1 & W2 -- failed: schedule --> RZ[[Redis sorted set<br/>hookrelay:retry]]
    RZ -- when due --> RQ
    R[Reaper] -. expired leases / lost ids .-> RQ
```

**Delivery lifecycle:** `pending → in_progress → succeeded`, or `→ pending (retry) → … → dead`.

### Key design decisions

- **PostgreSQL is the source of truth; Redis only holds ids.** If Redis restarts and loses the queue,
  the reaper rebuilds it from `deliveries` rows that are `pending` but overdue. No event is lost.
- **Atomic claim.** A worker claims a delivery with
  `UPDATE deliveries SET status='in_progress' … WHERE id=? AND status='pending'`. Only one worker can win,
  so an id that ends up in the queue twice (after a replay or reaper re-queue) is never sent twice concurrently.
- **At-least-once delivery.** If a worker crashes after the subscriber received the request but before
  saving the result, the request is sent again. Exactly-once delivery over HTTP isn't possible, so every
  request carries `X-HookRelay-Event-Id` and receivers de-duplicate on it, as `scripts/mock_subscriber.py` does.
- **Queue after commit.** Delivery ids are pushed to Redis only after the database transaction commits,
  so a worker never pops an id that doesn't exist yet.
- **Rate-limited deliveries don't use up attempts.** They're put back for 250 ms without counting as a failure.

## Quick start

```bash
cp .env.example .env
docker compose up --build              # API on :8000, mock receiver on :9000
docker compose up --scale worker=3     # optional: more delivery workers
```

Dashboard: http://localhost:8000/ui (key: `change-me`) · Interactive API docs: http://localhost:8000/docs

```bash
KEY=change-me
# 1. Register a source. Keep the secret: the sender signs webhooks with it.
curl -s -X POST localhost:8000/sources -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
     -d '{"name":"shop"}'

# 2. Add a subscriber (the URL as seen from inside Docker).
curl -s -X POST localhost:8000/subscribers -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
     -d '{"source":"shop","url":"http://receiver:9000/hook","rate_limit_per_sec":50}'

# 3. Send a signed webhook.
SECRET=<secret from step 1>
BODY='{"order_id":1,"amount":499}'
SIG="sha256=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $2}')"
curl -s -X POST localhost:8000/hooks/shop -H "X-Signature: $SIG" -H "X-Event-Id: evt_1" \
     -H 'Content-Type: application/json' -d "$BODY"

# 4. See what happened.
curl -s localhost:8000/events/1 -H "X-API-Key: $KEY"
curl -s localhost:8000/metrics  -H "X-API-Key: $KEY"
```

## API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/hooks/{source}` | HMAC | Ingest a webhook |
| POST / GET | `/sources` | API key | Create / list sources |
| POST / GET | `/subscribers` | API key | Create / list subscribers |
| PATCH | `/subscribers/{id}` | API key | Enable/disable, change rate limit |
| GET | `/events`, `/events/{id}` | API key | Browse events and their deliveries |
| POST | `/events/{id}/replay` | API key | Re-send an event (optionally `?subscriber_id=`) |
| GET | `/deliveries?status=dead` | API key | Dead-letter queue (any status works) |
| POST | `/deliveries/{id}/retry` | API key | Retry a dead delivery |
| GET | `/metrics`, `/health` | API key / none | Operations |

## Testing

```bash
pip install -r requirements-dev.txt
pytest -q          # 19 tests; uses SQLite + fakeredis, so no services are needed
```

The tests cover signature checks, idempotency, fan-out, retries and backoff, the dead-letter queue,
rate limiting, replay, double-processing protection, and crash recovery by the reaper.

### Load test

`scripts/loadtest.py` sends N signed webhooks (plus 100 duplicates) while the mock receiver fails 30% of requests
on purpose. It then waits and checks that every event was delivered or dead-lettered.

```bash
docker compose up -d --build
python scripts/loadtest.py --events 2000 --concurrency 50
```

Sample run on a laptop (everything in Docker Compose, receiver failing 30% of requests on purpose):

```
INGEST   246 webhooks/sec   p50 194 ms   p95 251 ms   p99 406 ms
DELIVERY 2000/2000 events delivered in 51.8s   lost: 0
         2832 requests, 832 failed on purpose and were retried, 0 bad signatures
         avg delivery latency 4.29 ms, dead-lettered: 0
```

**Crash test:** killing the worker with `kill -9` during an 800-event run, then restarting it, still delivered
800/800 events. The reaper re-queued the in-flight work, and the receiver de-duplicated the one repeated request.

## Project layout

```
app/
  main.py        HTTP API (ingest, admin, replay, metrics)
  delivery.py    claim → rate-limit → sign → send → record; backoff; reaper
  worker.py      multi-threaded worker loop with graceful shutdown
  queue.py       Redis queue, retry sorted set, token-bucket Lua script
  models.py      sources, subscribers, events, deliveries
  security.py    HMAC sign/verify, admin key
frontend/        React + TypeScript dashboard (Vite); built into the Docker image and served at /ui
scripts/
  mock_subscriber.py   fake receiver that verifies signatures and fails on purpose
  loadtest.py          end-to-end load and loss test
tests/                 pytest suite
```

## Possible extensions

Database migrations with Alembic · JWT-based admin auth · Prometheus metrics · a circuit breaker
that pauses a subscriber after repeated failures · per-subscriber event filtering.
