#!/usr/bin/env bash
# Студия эффектов: start | stop | restart | status | build | dev.
# Сервер — studio/server (FastAPI, свой .venv), интерфейс — studio/web (React + Vite, собирается в studio/web/dist).
# Работает службой systemd пользователя holo-fx-studio на 127.0.0.1:8091 (её запускают и scripts/up.sh, и кнопка
# «запустить» в holo-hub). dev — сервер + Vite с горячей перезагрузкой на :5391.
set -uo pipefail
cd "$(dirname "$0")"
ROOT="$PWD"
UNIT=holo-fx-studio
PORT="${FX_PORT:-8091}"
API="${HOLO_API:-http://127.0.0.1:5000}"
SRV="$ROOT/studio/server"; WEB="$ROOT/studio/web"; PY="$SRV/.venv/bin/python"
mkdir -p .share

ensure() {
  if [ ! -x "$PY" ] || [ ! -f "$SRV/.venv/.deps-$(sha256sum "$SRV/pyproject.toml" | cut -c1-12)" ]; then
    echo "· python: зависимости сервера"
    (cd "$SRV" && { [ -x "$PY" ] || uv venv --python 3.12 -q .venv; } && uv pip install --python "$PY" -q -r pyproject.toml \
      && rm -f .venv/.deps-* && touch ".venv/.deps-$(sha256sum pyproject.toml | cut -c1-12)") || exit 1
  fi
  local stamp="$WEB/node_modules/.deps-$(sha256sum "$WEB/package.json" | cut -c1-12)"
  if [ ! -f "$stamp" ]; then echo "· npm install"; (cd "$WEB" && npm install --no-fund --no-audit -s && rm -f node_modules/.deps-* && touch "$stamp") || exit 1; fi
  # сборка интерфейса, если исходники новее сборки
  if [ ! -f "$WEB/dist/index.html" ] || [ -n "$(find "$WEB/src" "$WEB/index.html" "$WEB/vite.config.ts" -newer "$WEB/dist/index.html" -print -quit)" ]; then
    echo "· сборка интерфейса"; (cd "$WEB" && npm run -s build >/dev/null) || { echo "сборка не удалась: cd studio/web && npm run build"; exit 1; }
  fi
}

case "${1:-}" in
  start)
    if systemctl --user is-active --quiet "$UNIT"; then echo "уже работает: http://127.0.0.1:$PORT"; exit 0; fi
    ensure
    systemctl --user reset-failed "$UNIT" 2>/dev/null || true
    systemd-run --user --unit="$UNIT" --description="Holo: студия эффектов (127.0.0.1:$PORT)" --working-directory="$SRV" \
      -E "PATH=$PATH" -E "PYTHONPATH=$SRV" -E "FX_PORT=$PORT" -E "HOLO_API=$API" -p Restart=on-failure -p RestartSec=5 -p MemoryMax=4G \
      -p StandardOutput=append:"$ROOT/.share/studio.log" -p StandardError=append:"$ROOT/.share/studio.log" \
      "$PY" -m fxstudio.main >/dev/null
    echo "студия эффектов: http://127.0.0.1:$PORT" ;;
  stop) systemctl --user stop "$UNIT" 2>/dev/null; echo "остановлена" ;;
  restart) "$0" stop >/dev/null; "$0" start ;;
  status) if systemctl --user is-active --quiet "$UNIT"; then echo "работает: http://127.0.0.1:$PORT"; else echo "не запущена"; fi ;;
  build) ensure; echo "собрано: studio/web/dist" ;;
  dev) ensure; (cd "$SRV" && PYTHONPATH="$SRV" FX_PORT="$PORT" "$PY" -m uvicorn fxstudio.main:app --host 127.0.0.1 --port "$PORT" --reload) &
       trap 'kill %1' EXIT; (cd "$WEB" && FX_PORT="$PORT" npx vite) ;;
  *) echo "usage: $0 start|stop|restart|status|build|dev" ;;
esac
