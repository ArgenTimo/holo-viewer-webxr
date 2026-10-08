"""Settings of the effects studio server (env → defaults). Everything the studio keeps lives in <repo>/.studio-data/."""
from __future__ import annotations

import os
import shutil
from dataclasses import dataclass
from pathlib import Path

SERVER_ROOT = Path(__file__).resolve().parents[1]          # studio/server
REPO = SERVER_ROOT.parents[1]                              # holo-viewer-webxr


@dataclass
class Config:
    host: str = "127.0.0.1"
    port: int = int(os.environ.get("FX_PORT", 8091))
    api: str = os.environ.get("HOLO_API", "http://127.0.0.1:5000")       # holo-web Hosting (REST /api/v1)
    fn: str = os.environ.get("HOLO_FN", "http://127.0.0.1:5001")         # holo-web functions emulator
    project: str = os.environ.get("HOLO_PROJECT", "demo-holo-web")
    region: str = "us-central1"
    hub: str = os.environ.get("HUB_URL", "http://127.0.0.1:8700")
    claude: str = shutil.which("claude") or "claude"
    data_dir: Path = REPO / ".studio-data"
    web_dist: Path = REPO / "studio" / "web" / "dist"

    @property
    def sessions_dir(self) -> Path:
        return self.data_dir / "sessions"


CFG = Config()
CFG.data_dir.mkdir(parents=True, exist_ok=True)
