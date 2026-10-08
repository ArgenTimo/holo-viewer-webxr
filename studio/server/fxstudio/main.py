"""holo-effects-studio server: the UI (studio/web/dist), core/ and vendor/ (the engine and three.js the UI shares
with the demo), the holo-web proxy, and the platform contract (state, models, jobs, /ws, Claude sessions, capture).
Listens on 127.0.0.1 only. Run: studio.sh (systemd unit holo-fx-studio)."""
from __future__ import annotations

import asyncio
import re
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from . import capture, db, effects, events, holoweb, pty_sessions, state
from .config import CFG, REPO


@asynccontextmanager
async def lifespan(app: FastAPI):
    events.bind_loop(asyncio.get_running_loop())
    db.conn()
    db.x("UPDATE sessions SET alive=0")                       # PTYs do not survive a restart; the UI offers «continue»
    yield


app = FastAPI(title="holo-effects-studio", lifespan=lifespan)
OWN = {f"127.0.0.1:{CFG.port}", f"localhost:{CFG.port}"}


@app.middleware("http")
async def guard(request: Request, call_next):
    """the studio signs holo-web calls itself, so it serves only this computer (Host: DNS rebinding) and accepts writes
    only from its own page or from local tools without a browser Origin (CSRF) — as scripts/serve.py did"""
    if (request.headers.get("host") or "").lower() not in OWN:
        return JSONResponse({"error": "forbidden host"}, status_code=403)
    origin = request.headers.get("origin")
    if request.method not in ("GET", "HEAD", "OPTIONS") and origin and origin.lower() not in {"http://" + h for h in OWN}:
        return JSONResponse({"error": "forbidden origin"}, status_code=403)
    return await call_next(request)


for r in (holoweb.router, effects.router, state.router, capture.router, pty_sessions.router):
    app.include_router(r)


@app.get("/api/health")
def health():
    return {"ok": True, "holo_web": CFG.api, "project": CFG.project}


def build_id() -> str | None:
    try:
        m = re.search(r'src="/assets/([^"]+\.js)"', (CFG.web_dist / "index.html").read_text())
        return m.group(1) if m else None
    except OSError:
        return None


@app.websocket("/ws")
async def ws(sock: WebSocket):
    await sock.accept()
    cid, q = events.subscribe()

    async def receive():
        while True:
            m = await sock.receive_json()
            if m.get("type") == "active":
                events.client_report(cid, active=True)
            elif m.get("type") == "build":
                events.client_report(cid, current=bool(m.get("current")))

    rx = asyncio.create_task(receive())
    try:
        await sock.send_json({"type": "hello", "build": build_id(), "client": cid})
        while not rx.done():
            get = asyncio.create_task(q.get())
            done, _ = await asyncio.wait({get, rx}, return_when=asyncio.FIRST_COMPLETED)
            if get in done:
                await sock.send_text(get.result())
            else:
                get.cancel()
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        rx.cancel()
        events.unsubscribe(cid)


# the engine and three.js, shared with the demo (the UI bundles them; xr-sim.js is a classic script loaded by URL)
app.mount("/core", StaticFiles(directory=REPO / "core"), name="core")
app.mount("/vendor", StaticFiles(directory=REPO / "vendor"), name="vendor")
app.mount("/dev", StaticFiles(directory=REPO / "dev", html=True), name="dev")    # phone.html, effects-check.html
app.mount("/demo", StaticFiles(directory=REPO / "demo", html=True), name="demo")  # dev/phone.html frames the demo


@app.get("/studio/")
def old_url():
    return RedirectResponse("/")


if CFG.web_dist.exists():
    app.mount("/assets", StaticFiles(directory=CFG.web_dist / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = (CFG.web_dist / path).resolve()
        if path and f.is_file() and CFG.web_dist.resolve() in f.parents:
            return FileResponse(f)
        return FileResponse(CFG.web_dist / "index.html", headers={"Cache-Control": "no-cache"})
else:
    @app.get("/")
    def no_frontend():
        return JSONResponse({"error": "UI not built: ./studio.sh build"}, status_code=503)


def run() -> None:
    import uvicorn
    uvicorn.run("fxstudio.main:app", host=CFG.host, port=CFG.port, log_level="warning")


if __name__ == "__main__":
    run()
