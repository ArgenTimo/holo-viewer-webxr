#!/usr/bin/env bash
# Студия эффектов для платформы holo-hub: start | stop | restart | status.
# Хаб зовёт ./studio.sh start по кнопке «запустить» (holo-hub/config.toml, id fx).
# Сама студия — служба systemd пользователя holo-fx-studio (scripts/up.sh поднимает
# её вместе с демо и туннелем); здесь — только она, без демо.
set -uo pipefail
cd "$(dirname "$0")"
UNIT=holo-fx-studio
API="${HOLO_API:-http://127.0.0.1:5000}"
mkdir -p .share
case "${1:-}" in
  start)
    if systemctl --user is-active --quiet "$UNIT"; then echo "уже работает: http://127.0.0.1:8091"; exit 0; fi
    systemctl --user reset-failed "$UNIT" 2>/dev/null || true
    systemd-run --user --unit="$UNIT" --description="Holo: студия эффектов (127.0.0.1:8091)" --working-directory="$PWD" \
      -E "PATH=$PATH" -p Restart=on-failure -p RestartSec=5 -p MemoryMax=1G \
      -p StandardOutput=append:"$PWD/.share/studio.log" -p StandardError=append:"$PWD/.share/studio.log" \
      "$(command -v python3)" scripts/serve.py studio --port 8091 --api "$API" >/dev/null
    echo "студия эффектов: http://127.0.0.1:8091" ;;
  stop) systemctl --user stop "$UNIT" 2>/dev/null; echo "остановлена" ;;
  restart) systemctl --user restart "$UNIT" 2>/dev/null || "$0" start ;;
  status) if systemctl --user is-active --quiet "$UNIT"; then echo "работает: http://127.0.0.1:8091"; else echo "не запущена"; fi ;;
  *) echo "usage: $0 start|stop|restart|status" ;;
esac
