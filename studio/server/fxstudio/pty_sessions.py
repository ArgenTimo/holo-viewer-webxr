# vendored from holo-studio/backend/hstudio/pty_sessions.py (2026-10-07; itself from holo-animation-studio): MCP «fx»
"""Claude Code sessions in PTYs owned by the backend (they survive page reloads; the UI attaches over WebSocket).
Each session: data/sessions/<id>/ = cwd with
  .mcp.json              only the studio MCP server (claude runs with --strict-mcp-config: the neighbours' MCP
                         servers, e.g. a Blender MCP of another session, are not reachable from studio sessions)
  .claude/settings.json  studio MCP tools pre-allowed
  CLAUDE.md              what the session is and how to drive the studio
Restore after a server restart = `claude --continue` in the same folder (the conversation is resumed)."""
from __future__ import annotations

import asyncio
import json
import os
import re
import threading
from collections import deque
from pathlib import Path

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from ptyprocess import PtyProcessUnicode

from . import db, events, guard
from .config import CFG, SERVER_ROOT

router = APIRouter(prefix="/api")
SCROLLBACK = 400_000          # characters kept per session for re-attaching terminals


class Live:
    def __init__(self, sid: str, proc: PtyProcessUnicode):
        self.sid, self.proc = sid, proc
        self.buf: deque[str] = deque()
        self.size = 0
        self.clients: set[asyncio.Queue] = set()
        self.loop: asyncio.AbstractEventLoop | None = None
        threading.Thread(target=self._reader, daemon=True).start()

    def _reader(self):
        while True:
            try:
                data = self.proc.read(65536)
            except EOFError:
                break
            except Exception:                                       # noqa: BLE001
                break
            self.buf.append(data); self.size += len(data)
            while self.size > SCROLLBACK and len(self.buf) > 1:
                self.size -= len(self.buf.popleft())
            for q in list(self.clients):
                if self.loop:
                    self.loop.call_soon_threadsafe(q.put_nowait, data)
        db.x("UPDATE sessions SET alive=0 WHERE id=?", self.sid)
        LIVE.pop(self.sid, None)
        events.publish({"type": "session", "id": self.sid, "alive": False})
        for q in list(self.clients):
            if self.loop:
                self.loop.call_soon_threadsafe(q.put_nowait, None)


    def tail(self, n: int = 1500) -> str:
        """last ~n characters of output as plain text (ANSI escapes removed)"""
        out, size = [], 0
        for chunk in reversed(self.buf):
            out.append(chunk); size += len(chunk)
            if size >= n * 4:                                       # escapes inflate the raw stream
                break
        raw = _MOVE.sub(" ", "".join(reversed(out)))              # claude's TUI places words by cursor moves
        return _ANSI.sub("", raw)[-n:]

    def in_dialog(self) -> bool:
        """claude shows a modal (folder trust, a permission question, …): typed text would answer the menu"""
        return bool(_DIALOG.search(self.tail()))


_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\x1b[@-_]")
_MOVE = re.compile(r"\x1b\[\d*[CG]")
_DIALOG = re.compile(r"Enter\s+to\s+confirm|trust\s+this\s+folder|Do\s+you\s+want\s+to\s+proceed", re.I)

LIVE: dict[str, Live] = {}


def _session_dir(sid: str) -> Path:
    if not guard.session_id(sid):                          # ids come from URLs: never let one walk out of sessions/
        raise HTTPException(400, "bad session id")
    return CFG.sessions_dir / sid


SESSION_GUIDE = SERVER_ROOT / "fxstudio" / "session_claude.md"


def _write_session_files(sid: str, title: str) -> Path:
    d = _session_dir(sid)
    (d / ".claude").mkdir(parents=True, exist_ok=True)
    py = SERVER_ROOT / ".venv" / "bin" / "python"
    (d / ".mcp.json").write_text(json.dumps({"mcpServers": {"fx": {
        "type": "stdio", "command": str(py), "args": ["-m", "fxstudio.mcp_server"],
        "env": {"STUDIO_SESSION": sid, "PYTHONPATH": str(SERVER_ROOT), "HUB_URL": CFG.hub,
                "STUDIO_URL": f"http://{CFG.host}:{CFG.port}"}}}}, indent=1))
    # the studio's tools and files inside the session folder without a prompt; everything else still asks
    (d / ".claude" / "settings.json").write_text(json.dumps({"permissions": {"allow": [
        "mcp__fx__*", "Read", f"Edit({d}/**)"]}}, indent=1))
    guide = SESSION_GUIDE.read_text().replace("{title}", title).replace("{sid}", sid).replace("{py}", str(py)) \
        .replace("{dir}", str(d))
    (d / "CLAUDE.md").write_text(guide)
    return d



def _claude_env(**extra) -> dict:
    """the environment of a session's claude: this server's, WITHOUT the Claude Code variables it may have inherited
    (started from a Claude Code terminal it carries CLAUDE_CODE_CHILD_SESSION / CLAUDE_CODE_SESSION_ID / CLAUDECODE —
    then every studio session ran as a «child» of that session and its conversation was never saved, so «continue»
    had nothing to continue; 2026-10-07)"""
    env = {k: v for k, v in os.environ.items() if not (k.startswith("CLAUDE_CODE") or k in ("CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT"))}
    env.update(TERM="xterm-256color", COLORTERM="truecolor", **extra)
    return env


def _has_conversation(d: Path) -> bool:
    """claude --continue needs a saved conversation of this folder (~/.claude/projects/<folder as a slug>/*.jsonl)"""
    slug = re.sub(r"[^A-Za-z0-9]", "-", str(d))
    return any((Path.home() / ".claude" / "projects" / slug).glob("*.jsonl"))

def _spawn(sid: str, resume: bool) -> Live:
    d = _session_dir(sid)
    lost = resume and not _has_conversation(d)
    if lost:
        resume = False
    cmd = [CFG.claude, "--mcp-config", str(d / ".mcp.json"), "--strict-mcp-config"] + (["--continue"] if resume else [])
    env = _claude_env(STUDIO_SESSION=sid)
    proc = PtyProcessUnicode.spawn(cmd, cwd=str(d), env=env, dimensions=(30, 120))
    live = Live(sid, proc)
    if lost:
        live.buf.appendleft("\r\n\x1b[33m[предыдущий разговор этой сессии не сохранился — начат новый в той же папке. "
                            "Сделанное сессией (версии, регионы, файлы в work/) на месте.]\x1b[0m\r\n")
    LIVE[sid] = live
    db.x("UPDATE sessions SET alive=1 WHERE id=?", sid)
    events.publish({"type": "session", "id": sid, "alive": True})
    return live


def _row(sid: str) -> dict:
    r = db.q1("SELECT * FROM sessions WHERE id=?", sid)
    if r:
        r["alive"] = sid in LIVE
    return r


def mark_all_dead() -> None:
    db.x("UPDATE sessions SET alive=0")


# ---------------------------------------------------------------- REST
@router.get("/sessions")
def list_sessions():
    return [dict(r, alive=r["id"] in LIVE) for r in db.q("SELECT * FROM sessions WHERE closed=0 ORDER BY created_at")]


@router.post("/sessions")
def create_session(body: dict | None = None):
    n = len(db.q("SELECT id FROM sessions")) + 1                 # titles keep counting after closed sessions
    title = (body or {}).get("title") or f"Сессия {n}"
    sid = db.new_id("ses")
    d = _write_session_files(sid, title)
    db.x("INSERT INTO sessions (id, title, cwd, created_at, alive) VALUES (?,?,?,?,0)", sid, title, str(d), db.now())
    _spawn(sid, resume=False)
    return _row(sid)


@router.post("/sessions/{sid}/restore")
def restore_session(sid: str):
    r = db.q1("SELECT * FROM sessions WHERE id=?", sid)
    if not r:
        raise HTTPException(404)
    if sid not in LIVE:
        _write_session_files(sid, r["title"])
        _spawn(sid, resume=True)
    return _row(sid)


@router.patch("/sessions/{sid}")
def rename_session(sid: str, body: dict):
    db.x("UPDATE sessions SET title=? WHERE id=?", body.get("title", "")[:60], sid)
    events.publish({"type": "session", "id": sid})
    return _row(sid)


@router.delete("/sessions/{sid}")
def close_session(sid: str):
    live = LIVE.pop(sid, None)
    if live and live.proc.isalive():
        live.proc.terminate(force=True)
    db.x("UPDATE sessions SET closed=1, alive=0 WHERE id=?", sid)   # hidden; the folder (conversation) is kept
    events.publish({"type": "session", "id": sid, "closed": True})
    return {"ok": True}


# ---------------------------------------------------------------- terminal stream
@router.websocket("/pty/{sid}")
async def pty_ws(sock: WebSocket, sid: str):
    if not guard.ws_ok(sock.headers):                     # a terminal = commands on this computer: own pages only
        await sock.close(code=4403)
        return
    await sock.accept()
    live = LIVE.get(sid)
    if live is None:
        await sock.send_text("\r\n\x1b[33m[сессия не запущена — нажми «восстановить»]\x1b[0m\r\n")
        await sock.close()
        return
    live.loop = asyncio.get_running_loop()
    q: asyncio.Queue = asyncio.Queue()
    live.clients.add(q)
    await sock.send_text("".join(live.buf))

    async def pump_out():
        while True:
            data = await q.get()
            if data is None:
                await sock.send_text("\r\n\x1b[33m[процесс claude завершён]\x1b[0m\r\n")
                return
            await sock.send_text(data)

    out = asyncio.create_task(pump_out())
    try:
        while True:
            msg = await sock.receive_text()
            if msg.startswith("\x00resize:"):
                rows, cols = (int(v) for v in msg[8:].split("x"))
                if live.proc.isalive():
                    live.proc.setwinsize(max(5, rows), max(20, cols))
            elif live.proc.isalive():
                live.proc.write(msg)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        out.cancel()
        live.clients.discard(q)
