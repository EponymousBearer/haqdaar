"""Shared settings and clients for the three workers."""
import os

import httpx
import psycopg
from psycopg.rows import dict_row

DATABASE_URL = os.getenv("DATABASE_URL", "postgres://khidmat:khidmat@localhost:5432/khidmat")
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379")
API_URL = os.getenv("API_URL", "http://localhost:4000")
INTERNAL_TOKEN = os.getenv("INTERNAL_TOKEN", "dev-internal-token")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.1-flash-lite")

# Workers never write to the database. Every change goes through the API,
# which is the only writer of the ledger.
api = httpx.Client(base_url=API_URL, headers={"x-internal-token": INTERNAL_TOKEN}, timeout=30)


def db():
    """Read-only use: a short-lived connection that returns rows as dicts."""
    return psycopg.connect(DATABASE_URL, row_factory=dict_row, autocommit=True)
