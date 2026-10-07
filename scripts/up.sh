#!/usr/bin/env bash
# Поднимает демо и студию службами systemd пользователя — без привязки к
# терминалу, с перезапуском после сбоя:
#
#   bash scripts/up.sh          — поднять (что уже работает, не трогает)
#   bash scripts/up.sh restart  — перезапустить серверы (туннель и адрес остаются)
#   bash scripts/down.sh        — остановить всё
#
#   holo-demo         демо на 127.0.0.1:8090, API — стенд holo-web (:5000)
#   holo-demo-tunnel  HTTPS-ссылка на демо для всех (Cloudflare quick tunnel)
#   holo-fx-studio    студия эффектов на http://127.0.0.1:8091 — только этот компьютер;
#                     в платформе — вкладка «holo-effects-studio» в holo-hub (её ./studio.sh)
#
# Нужен стенд holo-web: bash scripts/stand-up.sh в holo-web.
#
# Почему Cloudflare, а не ngrok: ngrok с 2023 года не открывает туннель без
# аккаунта и токена, а quick tunnel — без регистрации. Его адрес меняется
# только при перезапуске службы туннеля; серверы можно перезапускать свободно.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE="$ROOT/.share"
API="${HOLO_API:-http://127.0.0.1:5000}"
mkdir -p "$STATE"

green() { printf '\033[32m%s\033[0m\n' "$*"; }
info() { printf '\033[36m%s\033[0m\n' "$*"; }
red() { printf '\033[31m%s\033[0m\n' "$*"; }

# --- cloudflared ------------------------------------------------------------------
CLOUDFLARED="$(command -v cloudflared || true)"
if [ -z "$CLOUDFLARED" ]; then
  CLOUDFLARED="$STATE/cloudflared"
  if [ ! -x "$CLOUDFLARED" ]; then
    case "$(uname -m)" in x86_64) arch=amd64 ;; aarch64 | arm64) arch=arm64 ;; *) red "Поставьте cloudflared сами"; exit 1 ;; esac
    info "Скачиваю cloudflared (один раз)..."
    curl -fsSL -o "$CLOUDFLARED.part" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$arch"
    chmod +x "$CLOUDFLARED.part" && mv "$CLOUDFLARED.part" "$CLOUDFLARED"
  fi
fi

run() { # unit, description, log, command...
  local unit=$1 desc=$2 log=$3; shift 3
  if systemctl --user is-active --quiet "$unit"; then info "$unit уже работает"; return; fi
  systemctl --user reset-failed "$unit" 2>/dev/null || true
  systemd-run --user --unit="$unit" --description="$desc" --working-directory="$ROOT" \
    -E "PATH=$PATH" -p Restart=on-failure -p RestartSec=5 -p MemoryMax=1G \
    -p StandardOutput=append:"$log" -p StandardError=append:"$log" "$@" >/dev/null
  info "$unit запущен"
}

if [ "${1:-}" = "restart" ]; then
  systemctl --user stop holo-demo holo-fx-studio 2>/dev/null || true
fi

curl -sf -o /dev/null -m 5 "$API/api/v1/health" || red "holo-web ($API) не отвечает — демо покажет «сервис недоступен». Запустите стенд: bash scripts/stand-up.sh в holo-web."

PY="$(command -v python3)"
run holo-demo "Holo: демо (127.0.0.1:8090)" "$STATE/demo.log" "$PY" scripts/serve.py demo --port 8090 --api "$API"
run holo-fx-studio "Holo: студия эффектов (127.0.0.1:8091)" "$STATE/studio.log" "$PY" scripts/serve.py studio --port 8091 --api "$API"
if ! systemctl --user is-active --quiet holo-demo-tunnel; then
  : >"$STATE/tunnel.log"
  rm -f "$STATE/url"
fi
# http2 поверх TCP, а не QUIC: QUIC-туннель рвался раз в несколько часов, и некоторые сети режут UDP.
run holo-demo-tunnel "Holo: HTTPS-туннель к демо" "$STATE/tunnel.log" "$CLOUDFLARED" tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:8090

info "Жду адрес туннеля..."
URL=""
for _ in $(seq 1 60); do
  URL="$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$STATE/tunnel.log" | tail -1 || true)"
  [ -n "$URL" ] && break
  sleep 1
done
[ -n "$URL" ] || { tail -20 "$STATE/tunnel.log" >&2; red "Туннель не дал адрес (журнал: .share/tunnel.log)"; exit 1; }
echo "$URL" >"$STATE/url"
for _ in $(seq 1 60); do curl -sf -o /dev/null -m 5 "$URL/demo/" && break; sleep 2; done

echo ""
green "════════════════════════════════════════════════════════════════"
green " Демо для всех (телефон, любая сеть):"
green "   $URL"
green " Студия (только этот компьютер):"
green "   http://127.0.0.1:8091"
green "════════════════════════════════════════════════════════════════"
node -e '
  const qrcode = require(process.argv[1]);
  const qr = qrcode(0, "L"); qr.addData(process.argv[2]); qr.make();
  const n = qr.getModuleCount(), m = 2, dark = (r, c) => r >= 0 && c >= 0 && r < n && c < n && qr.isDark(r, c);
  let out = "";
  for (let r = -m; r < n + m; r += 2) {
    let line = "";
    for (let c = -m; c < n + m; c++) {
      const t = dark(r, c), b = dark(r + 1, c);
      line += t && b ? " " : t ? "▄" : b ? "▀" : "█";
    }
    out += line + "\n";
  }
  process.stdout.write(out);
' "$ROOT/vendor/qrcode/qrcode.js" "$URL" 2>/dev/null || true
