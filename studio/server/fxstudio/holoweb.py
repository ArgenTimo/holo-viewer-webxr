"""holo-web for the studio: its callable functions (effect presets — decision 0034 of holo-web) and its REST API
(catalogue, files) proxied to the UI.

The studio is an internal tool on this computer without sign-in: calls to the functions EMULATOR are signed with a
local unsigned ID token (user «studio-local»; the emulator skips signature checks, a real holo-web would refuse it).
Ported from scripts/serve.py (studio mode) 2026-10-07."""
from __future__ import annotations

import base64
import json
import re
import time

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response, StreamingResponse

from .config import CFG

router = APIRouter()
HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailers", "transfer-encoding",
       "upgrade", "content-length", "content-encoding", "host"}
API_URL_RE = re.compile(rb'https?://[^"\s/]+(/api/v1/)')


class HoloWebError(Exception):
    def __init__(self, msg: str, code: str | None = None):
        super().__init__(msg)
        self.code = code


def studio_token(project: str) -> str:
    enc = lambda o: base64.urlsafe_b64encode(json.dumps(o, separators=(",", ":")).encode()).rstrip(b"=").decode()  # noqa: E731
    now = int(time.time())
    return enc({"alg": "none", "typ": "JWT"}) + "." + enc({
        "iss": "https://securetoken.google.com/" + project, "aud": project, "auth_time": now, "iat": now, "exp": now + 3600,
        "sub": "studio-local", "user_id": "studio-local", "email": "studio@holo.local",
        "firebase": {"identities": {}, "sign_in_provider": "custom"}}) + "."


def call(name: str, data: dict | None = None, timeout: float = 30) -> dict:
    """a holo-web callable -> its result (raises HoloWebError with holo-web's own message)"""
    url = f"{CFG.fn}/{CFG.project}/{CFG.region}/{name}"
    try:
        r = httpx.post(url, json={"data": data or {}}, timeout=timeout,
                       headers={"Authorization": "Bearer " + studio_token(CFG.project)})
    except httpx.HTTPError:
        raise HoloWebError("holo-web не отвечает. Запущен ли стенд (bash scripts/stand-up.sh в holo-web)?", "UNAVAILABLE") from None
    try:
        body = r.json()
    except ValueError:
        body = {}
    if body.get("error"):
        e = body["error"]
        raise HoloWebError(e.get("message") or "ошибка holo-web", e.get("status"))
    if r.status_code >= 400:
        raise HoloWebError(f"holo-web ответил {r.status_code}")
    return body.get("result") or {}


def catalog() -> dict:
    try:
        r = httpx.get(CFG.api + "/api/v1/catalog", timeout=15)
        r.raise_for_status()
        return r.json()
    except httpx.HTTPError as e:
        raise HoloWebError(f"каталог holo-web недоступен ({e.__class__.__name__}). Запущен ли стенд?", "UNAVAILABLE") from None


# ---------------------------------------------------------------- proxy for the UI (catalogue, files, functions)
async def _proxy(request: Request, upstream: str, path: str, rewrite: bool, sign: bool):
    q = request.url.query
    url = upstream.rstrip("/") + path + ("?" + q if q else "")
    headers = {k: v for k, v in request.headers.items()
               if k.lower() not in HOP and k.lower() not in ("origin", "referer", "cookie", "authorization")}
    if sign:
        headers["Authorization"] = "Bearer " + studio_token(path.strip("/").split("/")[0] or CFG.project)
    body = await request.body() if request.method in ("POST", "PUT", "PATCH") else None
    client = httpx.AsyncClient(timeout=120)
    try:
        resp = await client.send(client.build_request(request.method, url, headers=headers, content=body), stream=True)
    except httpx.HTTPError:
        await client.aclose()
        return Response(json.dumps({"error": {"code": "UNAVAILABLE", "message": "holo-web не отвечает"}}), status_code=503,
                        media_type="application/json", headers={"Cache-Control": "no-store"})
    out = {k: v for k, v in resp.headers.items() if k.lower() not in HOP}
    if rewrite and "json" in resp.headers.get("content-type", ""):
        data = await resp.aread()
        await resp.aclose(); await client.aclose()
        origin = f"{request.url.scheme}://{request.headers.get('host', '127.0.0.1')}".encode()
        data = API_URL_RE.sub(lambda m: origin + m.group(1), data)
        return Response(data, status_code=resp.status_code, headers=out)

    async def body_iter():
        try:
            async for chunk in resp.aiter_raw():
                yield chunk
        finally:
            await resp.aclose(); await client.aclose()
    return StreamingResponse(body_iter(), status_code=resp.status_code, headers=out)


@router.api_route("/api/v1/{path:path}", methods=["GET", "HEAD"])
async def api_v1(path: str, request: Request):
    return await _proxy(request, CFG.api, "/api/v1/" + path, True, False)


@router.api_route("/__fn/{path:path}", methods=["POST"])
async def fn_proxy(path: str, request: Request):
    return await _proxy(request, CFG.fn, "/" + path, False, True)


def http_error(e: HoloWebError) -> HTTPException:
    return HTTPException(503 if e.code == "UNAVAILABLE" else 400, str(e))
