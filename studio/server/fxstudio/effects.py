"""Effects: the layer library (read from the engine itself, core/fx/*.js — one source of truth), validation, the
WORKING DRAFT (kept by the server, so the UI, Claude and the platform see and edit the same effect), saved presets in
holo-web and the studio's own history of every saved version (view / restore).

Draft = {key, id?, name, icon, definition, version?, from?}; every change bumps `rev` and is broadcast
({type: draft, rev, author, origin}) — the UI that made it ignores its own echo (origin = its client id)."""
from __future__ import annotations

import json
import subprocess
import threading

from fastapi import APIRouter, HTTPException, Request

from . import db, events, holoweb
from .config import REPO

router = APIRouter(prefix="/api")
LIMITS = {"layers": 16, "params": 48, "bytes": 16 * 1024}       # holo-web decision 0034 (structural validation)
_spec: dict | None = None
_lock = threading.Lock()


def spec() -> dict:
    """{groups, layers: {type: {group, kind, label, note, requires, params}}, icons, templates} from core/fx/*.js"""
    global _spec
    with _lock:
        if _spec is None:
            js = ("const L=await import(process.argv[1]+'/core/fx/layers.js');const I=await import(process.argv[1]+'/core/fx/icons.js');"
                  "const P=await import(process.argv[1]+'/core/fx/presets.js');"
                  "const layers=Object.fromEntries(Object.entries(L.LAYERS).map(([k,v])=>[k,{group:v.group,kind:v.kind,label:v.label,"
                  "note:v.note||null,requires:v.requires||null,params:v.params}]));"
                  "console.log(JSON.stringify({groups:L.GROUPS,layers,icons:I.ICON_KEYS.map(k=>[k,I.iconLabel(k)]),templates:P.BUILTIN_PRESETS}))")
            out = subprocess.run(["node", "--input-type=module", "-e", js, str(REPO)], capture_output=True, text=True, timeout=30)
            if out.returncode != 0:
                raise RuntimeError("core/fx spec: " + out.stderr[-300:])
            _spec = json.loads(out.stdout)
    return _spec


def _is_curve(v) -> bool:
    return isinstance(v, dict) and any(isinstance(v.get(k), list) for k in ("ramp", "pulse", "flicker"))


def validate(defn: dict) -> dict:
    """{errors: [...] (holo-web would refuse), warnings: [...] (saved, but probably not what was meant)}"""
    errors, warnings = [], []
    if not isinstance(defn, dict) or not isinstance(defn.get("layers"), list):
        return {"errors": ["definition.layers должен быть списком"], "warnings": []}
    layers = defn["layers"]
    if not layers:
        errors.append("нужен хотя бы один слой")
    if len(layers) > LIMITS["layers"]:
        errors.append(f"слоёв {len(layers)} > {LIMITS['layers']} (предел holo-web)")
    n_params = sum(len([k for k in l if k not in ("type", "enabled")]) for l in layers if isinstance(l, dict))
    if n_params > LIMITS["params"]:
        errors.append(f"параметров {n_params} > {LIMITS['params']} (предел holo-web)")
    size = len(json.dumps(defn, ensure_ascii=False).encode())
    if size > LIMITS["bytes"]:
        errors.append(f"размер {size} Б > {LIMITS['bytes']} Б (предел holo-web)")
    if defn.get("trigger") not in ("always", "place"):
        errors.append("trigger: always | place")
    try:
        d = float(defn.get("duration_s", 0))
        if not 0 <= d <= 600:
            errors.append("duration_s: 0…600")
    except (TypeError, ValueError):
        errors.append("duration_s — число")
    sp = spec()["layers"]
    for i, l in enumerate(layers):
        if not isinstance(l, dict) or "type" not in l:
            errors.append(f"слой {i + 1}: нет type"); continue
        s = sp.get(l["type"])
        if not s:
            warnings.append(f"слой {i + 1}: неизвестный тип «{l['type']}» — сохранится, но не рисуется"); continue
        for k, v in l.items():
            if k in ("type", "enabled"):
                continue
            p = s["params"].get(k)
            if not p:
                warnings.append(f"слой {i + 1} ({s['label']}): лишний параметр «{k}»"); continue
            if p["kind"] == "number":
                vals = v.get("ramp") or v.get("pulse") or v.get("flicker") if _is_curve(v) else [v]
                for x in vals or []:
                    if not isinstance(x, (int, float)):
                        errors.append(f"слой {i + 1} ({s['label']}): «{p['label']}» — число или кривая"); break
                    if x < p["min"] or x > p["max"]:
                        warnings.append(f"слой {i + 1} ({s['label']}): «{p['label']}» {x} вне {p['min']}…{p['max']}"); break
            elif p["kind"] == "choice" and v not in [o[0] for o in p["options"]]:
                errors.append(f"слой {i + 1} ({s['label']}): «{p['label']}» = {v!r}, можно: {', '.join(o[0] for o in p['options'])}")
            elif p["kind"] == "color" and not (isinstance(v, str) and v.startswith("#") and len(v) in (4, 7)):
                errors.append(f"слой {i + 1} ({s['label']}): «{p['label']}» — цвет #rrggbb")
    return {"errors": errors, "warnings": warnings, "bytes": size, "params": n_params}


# ---------------------------------------------------------------- the working draft
def draft() -> dict:
    d = db.get("draft")
    if not d:
        t = spec()["templates"][1]
        d = {"doc": {"key": "draft", "name": t["name"], "icon": t.get("icon") or "star", "definition": t["definition"],
                     "from": t["id"]}, "dirty": False, "rev": 1, "author": "studio"}
        db.put("draft", d)
    return d


def set_draft(doc: dict, *, author: str, dirty: bool = True, origin: str | None = None, note: str | None = None) -> dict:
    if not isinstance(doc, dict) or not isinstance(doc.get("definition"), dict):
        raise HTTPException(400, "doc.definition обязателен")
    doc.setdefault("key", doc.get("id") or "draft")
    doc.setdefault("name", "Без названия")
    doc.setdefault("icon", "star")
    cur = draft()
    d = {"doc": doc, "dirty": dirty, "rev": cur["rev"] + 1, "author": author, "note": note}
    db.put("draft", d)
    events.publish({"type": "draft", "rev": d["rev"], "author": author, "origin": origin, "note": note})
    return d


@router.get("/draft")
def get_draft():
    d = draft()
    return {**d, "check": validate(d["doc"]["definition"])}


@router.put("/draft")
def put_draft(body: dict, request: Request):
    """{doc, dirty?, origin?, note?} — the UI (every edit, debounced) or Claude (author from X-Studio-Source)"""
    author = request.headers.get("x-studio-source", "user")
    d = set_draft(body.get("doc"), author=author, dirty=body.get("dirty", True), origin=body.get("origin"), note=body.get("note"))
    return {"rev": d["rev"], "check": validate(d["doc"]["definition"])}


@router.post("/check")
def check(body: dict):
    return validate(body.get("definition") or {})


@router.get("/spec")
def get_spec():
    return {**spec(), "limits": LIMITS}


# ---------------------------------------------------------------- saved presets (holo-web) + history
def _baseline(presets: list[dict]) -> None:
    """a preset saved before the studio kept history: its current state becomes the first known version"""
    for p in presets:
        if not db.q1("SELECT id FROM revs WHERE preset_id=? LIMIT 1", p["id"]):
            db.x("INSERT INTO revs (id, preset_id, version, name, icon, definition, author, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                 db.new_id("rev"), p["id"], p.get("version"), p.get("name"), p.get("icon"), json.dumps(p["definition"], ensure_ascii=False),
                 "holo-web", "как было в holo-web", db.now())


@router.get("/presets")
def list_presets():
    try:
        ps = holoweb.call("listEffectPresets").get("presets") or []
    except holoweb.HoloWebError as e:
        raise holoweb.http_error(e) from None
    _baseline(ps)
    counts = {r["preset_id"]: r["n"] for r in db.q("SELECT preset_id, COUNT(*) AS n FROM revs GROUP BY preset_id")}
    for p in ps:
        p["revs"] = counts.get(p["id"], 0)
    return ps


@router.post("/presets/save")
def save(body: dict, request: Request):
    """save the working draft (or body.doc) to holo-web as a new version; the studio keeps the definition"""
    author = request.headers.get("x-studio-source", "user")
    d = draft()
    doc = body.get("doc") or d["doc"]
    name = (doc.get("name") or "").strip()
    if not name:
        raise HTTPException(400, "дайте эффекту название")
    chk = validate(doc["definition"])
    if chk["errors"]:
        raise HTTPException(400, "holo-web не примет: " + "; ".join(chk["errors"]))
    payload = {"name": name, "icon": doc.get("icon") or "star", "definition": doc["definition"]}
    if doc.get("id"):
        payload["id"] = doc["id"]
    try:
        r = holoweb.call("saveEffectPreset", payload)
    except holoweb.HoloWebError as e:
        raise holoweb.http_error(e) from None
    db.x("INSERT INTO revs (id, preset_id, version, name, icon, definition, author, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
         db.new_id("rev"), r["id"], r.get("version"), name, payload["icon"], json.dumps(doc["definition"], ensure_ascii=False),
         author, body.get("note"), db.now())
    new = {**doc, "id": r["id"], "key": r["id"], "version": r.get("version"), "name": name}
    new.pop("from", None)
    set_draft(new, author=author, dirty=False, origin=body.get("origin"), note=f"сохранён v{r.get('version')}")
    events.publish({"type": "presets"})
    return {"id": r["id"], "version": r.get("version")}


@router.delete("/presets/{pid}")
def delete(pid: str, request: Request):
    try:
        holoweb.call("deleteEffectPreset", {"id": pid})
    except holoweb.HoloWebError as e:
        raise holoweb.http_error(e) from None
    d = draft()
    if d["doc"].get("id") == pid:                                # the open effect becomes an unsaved copy
        doc = {**d["doc"], "key": "draft"}
        doc.pop("id", None); doc.pop("version", None)
        set_draft(doc, author=request.headers.get("x-studio-source", "user"), dirty=True, note="удалён из holo-web — остался черновиком")
    events.publish({"type": "presets"})
    return {"ok": True}


@router.put("/presets/ui")
def set_ui(body: dict):
    """{items: [{id, in_ui, order}]} — which saved effects the AR panel shows, in which order"""
    try:
        holoweb.call("setEffectPresetsUi", {"items": body.get("items") or []})
    except holoweb.HoloWebError as e:
        raise holoweb.http_error(e) from None
    events.publish({"type": "presets"})
    return {"ok": True}


@router.get("/presets/{pid}/revs")
def revs(pid: str):
    rows = db.q("SELECT * FROM revs WHERE preset_id=? ORDER BY created_at DESC", pid)
    for r in rows:
        r["definition"] = json.loads(r["definition"])
    return rows


@router.post("/revs/{rid}/open")
def open_rev(rid: str, request: Request):
    """put an old version into the draft (unsaved): «save» then makes it the newest version = restore"""
    r = db.q1("SELECT * FROM revs WHERE id=?", rid)
    if not r:
        raise HTTPException(404)
    d = draft()
    base = d["doc"] if d["doc"].get("id") == r["preset_id"] else {"id": r["preset_id"], "key": r["preset_id"]}
    doc = {**base, "name": r["name"], "icon": r["icon"], "definition": json.loads(r["definition"])}
    set_draft(doc, author=request.headers.get("x-studio-source", "user"), dirty=True, note=f"открыта версия v{r['version']}")
    return {"ok": True}
