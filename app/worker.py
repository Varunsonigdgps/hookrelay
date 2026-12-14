"""Delivery worker. Run with:  python -m app.worker

Each thread loops: move due retries onto the queue, pop one delivery id, send it.
Every few seconds a thread also runs the reaper to recover crashed or lost work.
Start more containers (docker compose up --scale worker=3) to scale out.
"""
import logging
import signal
import threading
import time

import httpx

from . import queue
from .config import settings
from .db import init_db
from .delivery import process, reap

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("hookrelay.worker")

stop = threading.Event()


def run_loop(n: int) -> None:
    last_reap = 0.0
    with httpx.Client(follow_redirects=False) as http:
        while not stop.is_set():
            try:
                queue.move_due_retries()
                if time.monotonic() - last_reap > settings.reaper_interval_seconds:
                    reap()
                    last_reap = time.monotonic()

                delivery_id = queue.pop(timeout=1)
                if delivery_id is None:
                    continue
                result = process(delivery_id, http)
                log.info("thread=%d delivery=%d result=%s", n, delivery_id, result)
            except Exception:  # keep the worker alive; the reaper recovers whatever was in flight
                log.exception("thread=%d error while processing", n)
                time.sleep(1)


def main() -> None:
    init_db()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())

    threads = [threading.Thread(target=run_loop, args=(i,), daemon=True) for i in range(settings.worker_threads)]
    for t in threads:
        t.start()
    log.info("worker started with %d threads", len(threads))
    while not stop.is_set():
        time.sleep(0.5)
    log.info("shutting down, finishing in-flight deliveries")
    for t in threads:
        t.join(timeout=settings.delivery_timeout_seconds + 2)


if __name__ == "__main__":
    main()
