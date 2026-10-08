"""Who may talk to the studio. It runs Claude sessions (a terminal = commands on this computer) and signs holo-web
calls itself, so only this computer's own pages may use it:
- Host must be the studio's own (DNS rebinding);
- a browser request carries Origin: only the studio's own page (and its Vite dev server) — other sites in the same
  browser must not reach the terminal or the API (cross-site WebSocket hijacking, CSRF);
- no Origin = a local program (the platform hub, MCP, curl) — allowed: it already runs on this computer."""
from __future__ import annotations

import os
import re

from .config import CFG

DEV_PORT = int(os.environ.get("FX_DEV_PORT", 5391))
HOSTS = {f"127.0.0.1:{CFG.port}", f"localhost:{CFG.port}"}
ORIGINS = {f"http://{h}" for h in HOSTS} | {f"http://127.0.0.1:{DEV_PORT}", f"http://localhost:{DEV_PORT}"}
SID = re.compile(r"^ses_[0-9a-f]{12}$")


def host_ok(host: str | None) -> bool:
    return (host or "").lower() in HOSTS


def origin_ok(origin: str | None) -> bool:
    return origin is None or origin.lower() in ORIGINS


def ws_ok(headers) -> bool:
    return host_ok(headers.get("host")) and origin_ok(headers.get("origin"))


def session_id(v: str | None) -> str | None:
    """a session id from a request, only if it IS one (it becomes part of a file path)"""
    return v if v and SID.match(v) else None
