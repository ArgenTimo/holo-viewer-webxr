# vendored from holo-studio/backend/hstudio/events.py (2026-10-07; itself from holo-animation-studio)
"""In-process event bus -> WebSocket clients (UI) and, later, MCP. Events are small json dicts {type, ...}."""
from __future__ import annotations

import asyncio
import itertools
import json
import time
from typing import Any

_clients: dict[int, asyncio.Queue] = {}
# per UI client: last user activity (pointer/key/focus) + whether it runs the current build. Requests that need ONE
# answer (capture_view) go to the most recently active up-to-date tab, not to every open tab.
_meta: dict[int, dict] = {}
_ids = itertools.count(1)
_loop: asyncio.AbstractEventLoop | None = None


def bind_loop(loop: asyncio.AbstractEventLoop) -> None:
    global _loop
    _loop = loop


def subscribe() -> tuple[int, asyncio.Queue]:
    q: asyncio.Queue = asyncio.Queue(maxsize=1000)
    cid = next(_ids)
    _clients[cid] = q
    _meta[cid] = {"active": 0.0, "current": False, "connected": time.time()}
    return cid, q


def unsubscribe(cid: int) -> None:
    _clients.pop(cid, None)
    _meta.pop(cid, None)


def client_report(cid: int, active: bool = False, current: bool | None = None) -> None:
    m = _meta.get(cid)
    if m is None:
        return
    if active:
        m["active"] = time.time()
    if current is not None:
        m["current"] = current


def primary_client() -> int | None:
    """the up-to-date tab the user touched last (stale-build tabs only if nothing else is open)"""
    if not _meta:
        return None
    return max(_meta, key=lambda c: (_meta[c]["current"], _meta[c]["active"], _meta[c]["connected"]))


def publish(event: dict[str, Any], to: int | None = None) -> None:
    """thread-safe: callable from job threads as well as from the event loop. to = one client id (else all)"""
    msg = json.dumps(event, ensure_ascii=False)

    def _push():
        for cid, q in list(_clients.items()):
            if to is not None and cid != to:
                continue
            if q.full():
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            q.put_nowait(msg)

    if _loop is None:
        return
    try:
        running = asyncio.get_running_loop()
    except RuntimeError:
        running = None
    if running is _loop:
        _push()
    else:
        _loop.call_soon_threadsafe(_push)
