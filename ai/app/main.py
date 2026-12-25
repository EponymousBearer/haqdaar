"""AI workers. One process, one consumer group, three handlers.

To scale, run this container several times: Redis consumer groups hand each
event to exactly one of them.
"""
import logging
import os
import socket
import threading
import time
from contextlib import asynccontextmanager

import redis
from fastapi import FastAPI

from . import extractor, forecaster, matcher
from .common import REDIS_URL

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("worker")

STREAM, GROUP = "khidmat.events", "ai"
CONSUMER = f"{socket.gethostname()}-{os.getpid()}"


def handle(event: dict) -> None:
    kind, subject = event.get("type"), event.get("subject_id")
    if kind == "request.created":
        extractor.run(subject)
    elif kind == "form.confirmed":
        matcher.run(subject)
    elif kind == "meal.logged":
        forecaster.run()


def consume() -> None:
    r = redis.Redis.from_url(REDIS_URL, decode_responses=True)
    while True:
        try:
            try:
                r.xgroup_create(STREAM, GROUP, id="0", mkstream=True)
            except redis.ResponseError as e:
                if "BUSYGROUP" not in str(e):
                    raise
            while True:
                for _, messages in r.xreadgroup(GROUP, CONSUMER, {STREAM: ">"}, count=10, block=5000) or []:
                    for message_id, event in messages:
                        try:
                            handle(event)
                        except Exception:
                            log.exception("handler failed for %s", event.get("type"))
                        finally:
                            r.xack(STREAM, GROUP, message_id)
        except Exception:
            log.exception("consumer loop crashed; retrying in 2s")
            time.sleep(2)


def first_forecast() -> None:
    for _ in range(30):  # the API may still be starting
        try:
            forecaster.run()
            return
        except Exception:
            time.sleep(2)


@asynccontextmanager
async def lifespan(_: FastAPI):
    threading.Thread(target=consume, daemon=True).start()
    threading.Thread(target=first_forecast, daemon=True).start()
    yield


app = FastAPI(title="Khidmat AI workers", lifespan=lifespan)


@app.get("/health")
def health():
    return {"ok": True, "consumer": CONSUMER}


@app.post("/forecast/run")
def run_forecast():
    return {"locations": forecaster.run()}
