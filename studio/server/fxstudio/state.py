"""The studio's UI state for the platform (holo-hub contract): the open model (a holo-web catalogue model), the view
(3d | ar), the animation, playback. PATCH from the UI, Claude or the hub -> broadcast; the UI follows."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from . import db, events, holoweb

router = APIRouter(prefix="/api")
DEFAULT = {"studio": "fx", "model_id": None, "view": "3d", "animation": None, "speed": 1.0, "paused": False,
           "light": "studio", "textures": True, "bg": "dark"}
BGS = ("dark", "graphite", "grey", "light", "white")
KEYS = {"model_id", "view", "animation", "speed", "paused", "camera", "light", "textures", "bg"}


def state() -> dict:
    return {**DEFAULT, **(db.get("state") or {})}


@router.get("/state")
def get_state():
    return state()


@router.patch("/state")
def patch_state(body: dict, request: Request):
    st = state()
    st.update({k: v for k, v in body.items() if k in KEYS})
    if st["view"] not in ("3d", "ar"):
        raise HTTPException(400, "view: 3d | ar")
    if st["light"] not in ("studio", "neutral", "hard", "flat"):
        raise HTTPException(400, "light: studio | neutral | hard | flat")
    if st["bg"] not in BGS:
        raise HTTPException(400, f"bg: {' | '.join(BGS)}")
    db.put("state", {k: st[k] for k in KEYS if k in st})
    events.publish({"type": "state", "author": request.headers.get("x-studio-source", "user"), "origin": body.get("origin")})
    return st


def _local(url: str | None) -> str | None:
    """holo-web file URLs carry its public (tunnel) base — the UI loads them through this server"""
    if not url:
        return None
    i = url.find("/api/v1/")
    return url[i:] if i >= 0 else url


def _brief(m: dict) -> dict:
    return {"id": m["id"], "name": m.get("name") or m["id"], "kind": m.get("kind"), "rig_id": m.get("rig_id"),
            "animations": len(m.get("approved_animations") or []), "version": m.get("version"),
            "thumbnail": _local((m.get("thumbnail") or {}).get("url")), "height_m": m.get("height_m"),
            "tags": m.get("tags") or [], "published_at": m.get("published_at")}


@router.get("/models")
def models():
    """models of the holo-web catalogue (what the studio can show effects on)"""
    try:
        cat = holoweb.catalog()
    except holoweb.HoloWebError as e:
        raise holoweb.http_error(e) from None
    return [_brief(m) for m in cat.get("models") or []]


@router.get("/models/{mid}")
def model(mid: str):
    for m in models():
        if m["id"] == mid:
            return m
    raise HTTPException(404, "model")


@router.get("/jobs")
def jobs():
    """the studio runs no background jobs (renders are in the browser); the platform contract expects the list"""
    return []


@router.post("/jobs/{jid}/cancel")
def cancel_job(jid: str):
    raise HTTPException(404, "у студии эффектов нет фоновых задач")
