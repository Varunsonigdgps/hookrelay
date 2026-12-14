"""Redis structures used by HookRelay.

hookrelay:queue          LIST   delivery ids ready to be sent now
hookrelay:retry          ZSET   delivery ids waiting for a retry, scored by the time they become due
hookrelay:bucket:<sub>   HASH   token bucket state for one subscriber (rate limiting)

Redis only holds *pointers* (delivery ids). PostgreSQL is the source of truth, so if Redis
loses data the reaper can rebuild the queue from the deliveries table.
"""
import time

import redis

from .config import settings

QUEUE_KEY = "hookrelay:queue"
RETRY_KEY = "hookrelay:retry"
BUCKET_PREFIX = "hookrelay:bucket:"

_client: redis.Redis | None = None


def get_redis() -> redis.Redis:
    global _client
    if _client is None:
        _client = redis.Redis.from_url(settings.redis_url, decode_responses=True)
    return _client


def set_redis(client: redis.Redis) -> None:
    """Used by tests to swap in a fake Redis."""
    global _client
    _client = client


def enqueue(*delivery_ids: int) -> None:
    if delivery_ids:
        get_redis().rpush(QUEUE_KEY, *delivery_ids)


def schedule_retry(delivery_id: int, delay_seconds: float) -> None:
    get_redis().zadd(RETRY_KEY, {str(delivery_id): time.time() + delay_seconds})


def pop(timeout: int = 1) -> int | None:
    item = get_redis().blpop([QUEUE_KEY], timeout=timeout)
    return int(item[1]) if item else None


def move_due_retries(limit: int = 500) -> int:
    """Move retries whose time has come back onto the main queue.

    Several workers run this at once; ZREM returns 1 to only one of them for each id,
    so every due retry is moved exactly once.
    """
    r = get_redis()
    due = r.zrangebyscore(RETRY_KEY, "-inf", time.time(), start=0, num=limit)
    moved = 0
    for member in due:
        if r.zrem(RETRY_KEY, member):
            r.rpush(QUEUE_KEY, member)
            moved += 1
    return moved


# Token bucket, run atomically inside Redis so many workers share one limit per subscriber.
# The bucket refills at `rate` tokens per second up to `capacity`; each delivery takes one token.
_TOKEN_BUCKET_LUA = """
local key      = KEYS[1]
local rate     = tonumber(ARGV[1])
local capacity = tonumber(ARGV[2])
local now_ms   = tonumber(ARGV[3])

local state  = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(state[1])
local ts     = tonumber(state[2])
if tokens == nil then tokens = capacity end
if ts == nil then ts = now_ms end

tokens = math.min(capacity, tokens + (math.max(0, now_ms - ts) / 1000.0) * rate)
local allowed = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
end
redis.call('HSET', key, 'tokens', tostring(tokens), 'ts', tostring(now_ms))
redis.call('PEXPIRE', key, math.ceil(capacity / rate * 1000) + 1000)
return allowed
"""


def take_token(subscriber_id: int, rate_per_sec: float, burst: int) -> bool:
    r = get_redis()
    allowed = r.eval(
        _TOKEN_BUCKET_LUA, 1, f"{BUCKET_PREFIX}{subscriber_id}",
        rate_per_sec, burst, int(time.time() * 1000),
    )
    return int(allowed) == 1


def depth() -> dict:
    r = get_redis()
    return {"ready": r.llen(QUEUE_KEY), "scheduled_retries": r.zcard(RETRY_KEY)}
