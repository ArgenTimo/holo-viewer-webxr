#!/usr/bin/env bash
# Поднимает просмотрщик и публикует его по HTTPS-ссылке, которую можно открыть
# с телефона из любой сети.
#
# Зачем туннель: WebXR (AR), камера и часть API браузера работают только в
# secure context — https:// или localhost. Открыть http://192.168.x.x:8090 с
# телефона можно, но AR там не запустится. Cloudflare quick tunnel даёт
# настоящий сертификат без аккаунта и без открытия портов.
#
#   bash scripts/share.sh                 — порт 8090, API инстанса друга
#   VIEWER_PORT=8091 bash scripts/share.sh
#   HOLO_API=https://…  bash scripts/share.sh   — другой API
#
# Адрес API по умолчанию читается из ../holo-web/.friend/url (его пишет
# `npm run friend` в holo-web) при каждом запросе js/config.js, так что
# перезапуск туннеля API не ломает просмотрщик.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOLO_WEB="${HOLO_WEB:-$(cd "$ROOT/.." && pwd)/holo-web}"
STATE="$ROOT/.share"
PORT="${VIEWER_PORT:-8090}"
mkdir -p "$STATE"

red()  { printf '\033[31m%s\033[0m\n' "$*"; }
green(){ printf '\033[32m%s\033[0m\n' "$*"; }
info() { printf '\033[36m%s\033[0m\n' "$*"; }
die()  { red "ОШИБКА: $*"; exit 1; }

if [ -f "$STATE/pid" ] && kill -0 "$(cat "$STATE/pid")" 2>/dev/null; then
  die "уже запущено (pid $(cat "$STATE/pid")): $(cat "$STATE/url" 2>/dev/null || echo 'адрес ещё не получен')"
fi
if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  die "порт $PORT занят. Задайте другой: VIEWER_PORT=8091 bash scripts/share.sh"
fi

# --- API ----------------------------------------------------------------------
if [ -n "${HOLO_API:-}" ]; then
  export HOLO_API
  API_URL="$HOLO_API"
elif [ -f "$HOLO_WEB/.friend/url" ]; then
  export HOLO_API_FILE="$HOLO_WEB/.friend/url"
  API_URL="$(cat "$HOLO_API_FILE")"
else
  API_URL="$(sed -n "s/.*DEFAULT_API: *'\([^']*\)'.*/\1/p" "$ROOT/js/config.js")"
  red "Инстанс API друга не найден ($HOLO_WEB/.friend/url). Беру адрес из js/config.js: $API_URL"
  red "Запустите в holo-web: npm run friend"
fi
if curl -fsS -o /dev/null -m 10 "$API_URL/api/v1/health"; then
  green "API отвечает: $API_URL"
else
  red "API не отвечает: $API_URL/api/v1/health — каталог будет пустым, пока его не поднять."
fi

# --- cloudflared --------------------------------------------------------------
CLOUDFLARED="$(command -v cloudflared || true)"
[ -n "$CLOUDFLARED" ] || CLOUDFLARED="$HOLO_WEB/.tools/bin/cloudflared"
if [ ! -x "$CLOUDFLARED" ]; then
  CLOUDFLARED="$STATE/cloudflared"
  if [ ! -x "$CLOUDFLARED" ]; then
    case "$(uname -m)" in x86_64) arch=amd64 ;; aarch64 | arm64) arch=arm64 ;; *) die "поставьте cloudflared сами" ;; esac
    info "Скачиваю cloudflared (один раз)..."
    curl -fsSL -o "$CLOUDFLARED.part" \
      "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$arch"
    chmod +x "$CLOUDFLARED.part" && mv "$CLOUDFLARED.part" "$CLOUDFLARED"
  fi
fi

# --- запуск -------------------------------------------------------------------
SERVER_PID="" TUNNEL_PID=""
cleanup() {
  for pid in "$SERVER_PID" "$TUNNEL_PID"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  rm -f "$STATE/pid" "$STATE/url"
}
trap cleanup EXIT INT TERM
echo $$ >"$STATE/pid"

python3 "$ROOT/scripts/serve.py" "$PORT" >"$STATE/server.log" 2>&1 &
SERVER_PID=$!

# http2 поверх TCP, а не QUIC: QUIC-туннель у holo-web рвался раз в несколько
# часов, и некоторые сети режут UDP.
TUNNEL_LOG="$STATE/cloudflared.log"
: >"$TUNNEL_LOG"
"$CLOUDFLARED" tunnel --no-autoupdate --protocol http2 --url "http://127.0.0.1:$PORT" >>"$TUNNEL_LOG" 2>&1 &
TUNNEL_PID=$!

URL=""
for _ in $(seq 1 60); do
  URL="$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$TUNNEL_LOG" | head -1 || true)"
  [ -n "$URL" ] && break
  kill -0 "$TUNNEL_PID" 2>/dev/null || break
  sleep 0.5
done
[ -n "$URL" ] || { tail -20 "$TUNNEL_LOG" >&2; die "туннель не поднялся (журнал: .share/cloudflared.log)"; }
echo "$URL" >"$STATE/url"

info "Жду, пока адрес станет доступен из интернета..."
for _ in $(seq 1 60); do
  curl -fsS -o /dev/null -m 5 "$URL/" 2>/dev/null && break
  sleep 2
done

LINK="$URL/?api=$API_URL"
echo ""
green "════════════════════════════════════════════════════════════════"
green " Holo Viewer доступен по HTTPS. Откройте на телефоне:"
green ""
green "   $LINK"
green ""
green " Ссылка живёт, пока открыт этот терминал (Ctrl+C — остановить)."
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
' "$ROOT/vendor/qrcode/qrcode.js" "$LINK" 2>/dev/null || true
echo "$LINK" >"$STATE/link"

wait "$SERVER_PID" "$TUNNEL_PID"
