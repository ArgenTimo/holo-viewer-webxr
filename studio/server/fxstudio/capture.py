# vendored from holo-studio/backend/hstudio/capture.py (2026-10-07; itself from holo-animation-studio)
"""capture_view: the PNG of exactly what the user sees. The backend asks the open UI (WebSocket event) to grab its
viewport right after the next render and upload it; the request waits for the upload (timeout -> error).
Files: data/sessions/<session>/captures/<ts>_<viewport>.png (or data/captures/ without a session)."""
from __future__ import annotations

import asyncio
import time

from fastapi import APIRouter, HTTPException, Request

from . import db, events, guard
from .config import CFG

router = APIRouter(prefix="/api")
_pending: dict[str, asyncio.Future] = {}
_cams: dict[str, str] = {}                                     # capture id -> camera json (pick on captures)


@router.post("/capture")
async def capture(body: dict, request: Request):
    viewport = body.get("viewport", "main")                     # main (the view as it is) | 3d | ar
    sid = guard.session_id(request.headers.get("x-studio-session") or body.get("session_id"))   # part of a path
    cid = db.new_id("cap")
    fut = asyncio.get_running_loop().create_future()
    _pending[cid] = fut
    target = events.primary_client()           # ONE tab answers (every open tab used to race; a stale one won)
    if target is None:
        raise HTTPException(504, "no studio UI connected (open a browser tab with the studio)")
    events.publish({"type": "capture_request", "id": cid, "viewport": viewport, "t": body.get("t")}, to=target)
    try:
        png: bytes = await asyncio.wait_for(fut, timeout=float(body.get("timeout", 28)))
    except HTTPException:
        raise
    except asyncio.TimeoutError:
        raise HTTPException(504, "no studio UI answered (is a browser tab with the studio open?)")
    finally:
        _pending.pop(cid, None)
    d = (CFG.sessions_dir / sid / "captures") if sid else (CFG.data_dir / "captures")
    d.mkdir(parents=True, exist_ok=True)
    p = d / f"{time.strftime('%Y%m%d_%H%M%S')}_{cid[-6:]}_{viewport}.png"
    p.write_bytes(png)
    cam = _cams.pop(cid, None)
    if cam:
        p.with_suffix(".json").write_text(cam)
    return {"path": str(p), "bytes": len(png)}


@router.post("/capture/{cid}")
async def capture_upload(cid: str, request: Request):
    fut = _pending.get(cid)
    if fut is None or fut.done():
        return {"ok": False}
    if request.query_params.get("error"):                     # the UI could not grab (e.g. a hidden tab never rendered)
        fut.set_exception(HTTPException(409, f"studio UI: {request.query_params['error']}"))
        return {"ok": True}
    if request.query_params.get("cam"):
        _cams[cid] = request.query_params["cam"]
    fut.set_result(await request.body())
    return {"ok": True}
