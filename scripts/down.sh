#!/usr/bin/env bash
# Останавливает демо, студию и туннель (scripts/up.sh). Стенд holo-web не трогает.
set -uo pipefail
for unit in holo-demo-tunnel holo-demo holo-fx-studio; do
  if systemctl --user is-active --quiet "$unit"; then
    systemctl --user stop "$unit" && echo "$unit остановлен"
  fi
done
rm -f "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.share/url"
