"""MCP server «fx» of the effects studio (stdio; started by each Claude session of the studio from its .mcp.json).
A thin client of the SAME REST API the UI uses; every change is signed `claude:<session>` and lands in the studio's
working draft — the user sees it at once and can undo it (Ctrl+Z) or open an older version."""
from __future__ import annotations

import copy
import json
import os
import urllib.error
import urllib.request
from typing import Any

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.utilities.types import Image

URL = os.environ.get("STUDIO_URL", "http://127.0.0.1:8091")
SID = os.environ.get("STUDIO_SESSION", "")
HEADERS = {"Content-Type": "application/json", "X-Studio-Source": f"claude:{SID}" if SID else "claude", "X-Studio-Session": SID}

server = MCPServer("fx", instructions=(
    "Controls holo-effects-studio: effects for 3D characters in AR (hologram, scanlines, dissolve, fire, particles, "
    "arcs…) built as a STACK OF LAYERS. Start with layer_library (every layer type, its params, ranges, defaults) and "
    "get_effect (the effect open in the studio). Edit with set_effect / edit_layer / add_layer — the user sees every "
    "change live and can undo it. LOOK at the result with capture_view (needs the studio open in a browser). "
    "save_effect writes to holo-web (the shared catalogue the AR demo reads) — only when the user asked to save."))


def call(method: str, path: str, body: Any = None, timeout: float = 60) -> Any:
    req = urllib.request.Request(URL + path, method=method, headers=HEADERS,
                                 data=None if body is None else json.dumps(body).encode())
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"studio API {method} {path}: {e.code} {e.read().decode()[:400]}") from None


# ---------------------------------------------------------------- what exists
@server.tool()
def layer_library() -> dict:
    """Every layer type: group, label, what it does (note), params {name: {kind: number|color|choice, label, min, max,
    step, default, options}}; the curve format; the holo-web limits; icon keys. Any NUMBER param may be a curve:
    {ramp: [a, b], seconds, delay_s?, loop?: once|loop|pingpong, ease?: linear|in|out|inout} |
    {pulse: [min, max], hz} (smooth) | {flicker: [min, max], hz} (random jumps — flame, faulty lamp).
    Effect = {trigger: always|place, duration_s (0 = forever), loop, layers: [{type, enabled?, ...params}]}."""
    s = call("GET", "/api/spec")
    return {"groups": s["groups"], "layers": s["layers"], "limits": s["limits"], "icons": [k for k, _ in s["icons"]],
            "templates": [{"id": t["id"], "name": t["name"], "layers": [l["type"] for l in t["definition"]["layers"]]} for t in s["templates"]]}


@server.tool()
def get_state() -> dict:
    """Open model (holo-web catalogue), view (3d | ar), animation, playback speed / pause."""
    return call("GET", "/api/state")


@server.tool()
def set_state(model_id: str | None = None, view: str | None = None, animation: str | None = None,
              speed: float | None = None, paused: bool | None = None, light: str | None = None, textures: bool | None = None) -> dict:
    """Change what the studio shows (the user's screen follows): model, view 3d | ar, animation name, speed, pause,
    light (3D: studio | neutral | hard — grazing, shows relief | flat), textures on / off."""
    body = {k: v for k, v in (("model_id", model_id), ("view", view), ("animation", animation), ("speed", speed), ("paused", paused),
                               ("light", light), ("textures", textures)) if v is not None}
    return call("PATCH", "/api/state", body)


@server.tool()
def list_models() -> list:
    """Models of the holo-web catalogue: id, name, rig, number of approved animations."""
    return call("GET", "/api/models")


# ---------------------------------------------------------------- the open effect
@server.tool()
def get_effect() -> dict:
    """The effect open in the studio (the working draft): name, icon, saved id / version, definition, dirty (unsaved
    changes), check (errors holo-web would refuse, warnings)."""
    d = call("GET", "/api/draft")
    return {**d["doc"], "dirty": d["dirty"], "rev": d["rev"], "last_author": d.get("author"), "check": d["check"]}


def _put(doc: dict, note: str) -> dict:
    r = call("PUT", "/api/draft", {"doc": doc, "dirty": True, "note": note})
    return {"rev": r["rev"], "check": r["check"], "layers": [f"{i + 1}. {l['type']}{'' if l.get('enabled', True) else ' (off)'}" for i, l in enumerate(doc["definition"]["layers"])]}


@server.tool()
def set_effect(definition: dict | None = None, name: str | None = None, icon: str | None = None, note: str = "") -> dict:
    """Replace the open effect's definition and / or name / icon (the user sees it live; Ctrl+Z undoes). Not saved
    to holo-web — save_effect does that. Returns the validation."""
    doc = call("GET", "/api/draft")["doc"]
    if definition is not None:
        doc["definition"] = definition
    if name is not None:
        doc["name"] = name
    if icon is not None:
        doc["icon"] = icon
    return _put(doc, note or "Claude: эффект")


@server.tool()
def new_effect(name: str, definition: dict, icon: str = "sparkle") -> dict:
    """Start a NEW unsaved effect (the previous open one stays as it was in holo-web; unsaved changes of it are lost —
    check get_effect().dirty first)."""
    return _put({"key": "draft", "name": name, "icon": icon, "definition": definition}, f"Claude: новый эффект «{name}»")


@server.tool()
def edit_layer(index: int, params: dict | None = None, enabled: bool | None = None, note: str = "") -> dict:
    """Change params of layer `index` (1-based, as get_effect lists them): {param: value | curve}; enabled on/off."""
    doc = call("GET", "/api/draft")["doc"]
    layers = doc["definition"]["layers"]
    if not 1 <= index <= len(layers):
        raise ValueError(f"layer index 1…{len(layers)}")
    l = layers[index - 1]
    l.update(params or {})
    if enabled is True:
        l.pop("enabled", None)
    elif enabled is False:
        l["enabled"] = False
    return _put(doc, note or f"Claude: слой {index}")


@server.tool()
def add_layer(type: str, params: dict | None = None, at: int | None = None, note: str = "") -> dict:
    """Add a layer of `type` (layer_library) with params (missing ones = defaults) at position `at` (1-based; none =
    on top / last)."""
    spec = call("GET", "/api/spec")["layers"].get(type)
    if not spec:
        raise ValueError(f"no layer type {type!r} (layer_library)")
    layer = {"type": type, **{k: p["default"] for k, p in spec["params"].items()}, **(params or {})}
    doc = call("GET", "/api/draft")["doc"]
    layers = doc["definition"]["layers"]
    layers.insert(len(layers) if at is None else max(0, at - 1), layer)
    return _put(doc, note or f"Claude: + {spec['label']}")


@server.tool()
def remove_layer(index: int, note: str = "") -> dict:
    """Remove layer `index` (1-based)."""
    doc = call("GET", "/api/draft")["doc"]
    layers = doc["definition"]["layers"]
    if not 1 <= index <= len(layers) or len(layers) == 1:
        raise ValueError("no such layer / the last layer cannot go")
    layers.pop(index - 1)
    return _put(doc, note or f"Claude: − слой {index}")


@server.tool()
def move_layer(index: int, to: int) -> dict:
    """Move layer `index` to position `to` (1-based). Order matters: shader layers apply bottom → top."""
    doc = call("GET", "/api/draft")["doc"]
    layers = doc["definition"]["layers"]
    layers.insert(to - 1, layers.pop(index - 1))
    return _put(doc, f"Claude: слой {index} → {to}")


@server.tool()
def check_effect(definition: dict) -> dict:
    """Validate a definition without opening it (holo-web limits, param ranges, choices)."""
    return call("POST", "/api/check", {"definition": definition})


# ---------------------------------------------------------------- saved effects (holo-web) and their history
@server.tool()
def list_effects() -> list:
    """Effects saved in holo-web: id, name, icon, version, in_ui (on the AR panel) + order, layers, known versions."""
    return [{"id": p["id"], "name": p["name"], "icon": p.get("icon"), "version": p.get("version"), "in_ui": p.get("in_ui"),
             "order": p.get("order"), "layers": [l["type"] for l in p["definition"]["layers"]], "revs": p.get("revs")}
            for p in call("GET", "/api/presets")]


@server.tool()
def open_effect(effect_id: str) -> dict:
    """Open a saved effect (fxp_…) or a template (its id from layer_library().templates — opens as a copy)."""
    for p in call("GET", "/api/presets"):
        if p["id"] == effect_id:
            return _put({"key": p["id"], "id": p["id"], "name": p["name"], "icon": p.get("icon") or "star", "version": p.get("version"),
                         "definition": p["definition"]}, f"открыт «{p['name']}»") | {"dirty_now": False}
    for t in call("GET", "/api/spec")["templates"]:
        if t["id"] == effect_id:
            return _put({"key": "draft", "name": t["name"], "icon": t.get("icon") or "star", "definition": copy.deepcopy(t["definition"]),
                         "from": t["id"]}, f"шаблон «{t['name']}»")
    raise ValueError("no such effect / template")


@server.tool()
def save_effect(note: str = "") -> dict:
    """Save the open effect to holo-web (new version; the studio keeps its history). It changes the shared catalogue
    the AR demo reads — do it when the user asked to save."""
    return call("POST", "/api/presets/save", {"note": note})


@server.tool()
def effect_history(effect_id: str) -> list:
    """Saved versions of an effect (newest first): rev id, version, author, note, when, layers."""
    return [{"rev": r["id"], "version": r["version"], "author": r["author"], "note": r["note"], "t": r["created_at"],
             "layers": [l["type"] for l in r["definition"]["layers"]]} for r in call("GET", f"/api/presets/{effect_id}/revs")]


@server.tool()
def open_version(rev: str) -> dict:
    """Open an older saved version in the studio (unsaved; save_effect makes it the newest = restore)."""
    return call("POST", f"/api/revs/{rev}/open")


@server.tool()
def set_ar_panel(effect_ids: list[str]) -> dict:
    """Which saved effects the AR panel of the demo shows, in this order (others are hidden from the panel). Changes
    what every demo user sees — when the user asked."""
    ps = call("GET", "/api/presets")
    items = [{"id": p["id"], "in_ui": p["id"] in effect_ids, "order": effect_ids.index(p["id"]) if p["id"] in effect_ids else 0} for p in ps]
    return call("PUT", "/api/presets/ui", {"items": items})


# ---------------------------------------------------------------- seeing it
@server.tool()
def capture_view(viewport: str = "main", t: float | None = None) -> list:
    """Screenshot of the studio's view: 'main' = as the user sees it, '3d' = the 3D view, 'ar' = the AR phone.
    t = effect time in seconds to show (the timeline jumps there first; none = as it plays). Needs the studio open
    in a browser tab."""
    r = call("POST", "/api/capture", {"viewport": viewport, "session_id": SID, "t": t}, timeout=40)
    return [Image(path=r["path"]), f"saved: {r['path']}"]


@server.tool()
def task_report(task_id: str, status: str, summary: str) -> dict:
    """Report the result of a platform TASK you were given («[задача tsk_…]»): status done | failed, summary."""
    hub = os.environ.get("HUB_URL", "http://127.0.0.1:8700")
    req = urllib.request.Request(f"{hub}/api/tasks/{task_id}/report", method="POST", headers=HEADERS,
                                 data=json.dumps({"status": status, "summary": summary}).encode())
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read())


def main() -> None:
    server.run("stdio")


if __name__ == "__main__":
    main()
