"""SQLite of the studio: its UI state, the working draft, the history of every saved effect version (holo-web keeps
only a counter — the studio keeps the definitions, so any version can be viewed and restored), Claude sessions."""
from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid

from .config import CFG

SCHEMA = """
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS revs (id TEXT PRIMARY KEY, preset_id TEXT NOT NULL, version INTEGER, name TEXT, icon TEXT,
  definition TEXT NOT NULL, author TEXT, note TEXT, created_at REAL NOT NULL);
CREATE INDEX IF NOT EXISTS revs_p ON revs(preset_id, created_at);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT, cwd TEXT, created_at REAL NOT NULL,
  alive INTEGER DEFAULT 0, closed INTEGER DEFAULT 0);
"""
_local = threading.local()


def conn() -> sqlite3.Connection:
    c = getattr(_local, "c", None)
    if c is None:
        c = sqlite3.connect(CFG.data_dir / "studio.db", timeout=10, check_same_thread=False)
        c.row_factory = sqlite3.Row
        c.executescript(SCHEMA)
        _local.c = c
    return c


def q(sql: str, *a) -> list[dict]:
    return [dict(r) for r in conn().execute(sql, a).fetchall()]


def q1(sql: str, *a) -> dict | None:
    r = conn().execute(sql, a).fetchone()
    return dict(r) if r else None


def x(sql: str, *a) -> None:
    c = conn()
    c.execute(sql, a)
    c.commit()


def new_id(p: str) -> str:
    return f"{p}_{uuid.uuid4().hex[:12]}"


def now() -> float:
    return time.time()


def get(k: str, default=None):
    r = q1("SELECT v FROM kv WHERE k=?", k)
    return json.loads(r["v"]) if r else default


def put(k: str, v) -> None:
    x("INSERT INTO kv (k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", k, json.dumps(v, ensure_ascii=False))
