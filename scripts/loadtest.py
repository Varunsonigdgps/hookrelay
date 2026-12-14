"""End-to-end load test: sends N signed webhooks, waits for delivery, and checks nothing was lost.

Usage (with `docker compose up` running):
    python scripts/loadtest.py --events 2000 --concurrency 50

It creates a fresh source and subscriber, points the subscriber at the mock receiver,
then reports ingest throughput, ingest latency (p50/p95/p99) and end-to-end results.
"""
import argparse
import asyncio
import hashlib
import hmac
import json
import statistics
import time
import uuid

import httpx


def sign(secret: str, body: bytes) -> str:
    return "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


async def main(a):
    admin = {"X-API-Key": a.api_key}
    async with httpx.AsyncClient(timeout=30) as c:
        name = f"load-{uuid.uuid4().hex[:6]}"
        src = (await c.post(f"{a.api}/sources", json={"name": name}, headers=admin)).raise_for_status().json()
        sub = (await c.post(f"{a.api}/subscribers", headers=admin, json={
            "source": name, "url": a.subscriber_url,
            "rate_limit_per_sec": a.rate_limit, "burst": a.rate_limit,
        })).raise_for_status().json()
        await c.post(f"{a.receiver}/_reset")
        await c.post(f"{a.receiver}/_config", json={"secret": sub["secret"], "fail_rate": a.fail_rate})

        latencies: list[float] = []
        sem = asyncio.Semaphore(a.concurrency)

        async def send_one(i: int):
            body = json.dumps({"order_id": i, "amount": 100 + i}).encode()
            headers = {"X-Signature": sign(src["secret"], body), "X-Event-Id": f"evt_{i}",
                       "Content-Type": "application/json"}
            async with sem:
                t = time.perf_counter()
                r = await c.post(f"{a.api}/hooks/{name}", content=body, headers=headers)
                latencies.append((time.perf_counter() - t) * 1000)
                r.raise_for_status()

        print(f"sending {a.events} webhooks with concurrency {a.concurrency} "
              f"(receiver fails {a.fail_rate:.0%} of requests on purpose)...")
        start = time.perf_counter()
        await asyncio.gather(*(send_one(i) for i in range(a.events)))
        ingest_s = time.perf_counter() - start

        # Send some duplicates: these must not be delivered again.
        await asyncio.gather(*(send_one(i) for i in range(min(100, a.events))))

        q = statistics.quantiles(latencies, n=100)
        print(f"\nINGEST   {a.events / ingest_s:,.0f} webhooks/sec   "
              f"p50 {q[49]:.1f} ms   p95 {q[94]:.1f} ms   p99 {q[98]:.1f} ms")

        deadline = time.time() + a.wait
        while time.time() < deadline:
            stats = (await c.get(f"{a.receiver}/stats")).json()
            if stats["unique_events_received"] >= a.events:
                break
            await asyncio.sleep(1)
        e2e_s = time.perf_counter() - start
        metrics = (await c.get(f"{a.api}/metrics", headers=admin)).json()

        dead_rows = (await c.get(f"{a.api}/deliveries", headers=admin,
                                 params={"status": "dead", "subscriber_id": sub["id"], "limit": 500})).json()
        dead = len({d["event_id"] for d in dead_rows})
        lost = a.events - stats["unique_events_received"] - dead
        print(f"DELIVERY {stats['unique_events_received']}/{a.events} events delivered in {e2e_s:.1f}s   "
              f"lost: {lost}")
        print(f"         receiver saw {stats['requests']} requests, {stats['failed_on_purpose']} failed on "
              f"purpose and were retried, {stats['bad_signature']} bad signatures")
        print(f"         avg delivery latency {metrics['avg_delivery_latency_ms']} ms, "
              f"dead-lettered (kept for replay): {dead}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--api", default="http://localhost:8000")
    p.add_argument("--receiver", default="http://localhost:9000")
    p.add_argument("--subscriber-url", default="http://receiver:9000/hook",
                   help="receiver URL as seen from the worker container")
    p.add_argument("--api-key", default="change-me")
    p.add_argument("--events", type=int, default=1000)
    p.add_argument("--concurrency", type=int, default=50)
    p.add_argument("--fail-rate", type=float, default=0.3)
    p.add_argument("--rate-limit", type=float, default=1000)
    p.add_argument("--wait", type=int, default=180, help="seconds to wait for all deliveries")
    asyncio.run(main(p.parse_args()))
