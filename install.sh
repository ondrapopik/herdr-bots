#!/usr/bin/env bash
# Install herdr-bots: the CLI and role templates on the host, the mod in this Herdr app.
#   ./install.sh [host]        host: a machine from `hc machine ls` (default <host>),
#                              or "local" to install the CLI on this machine.
set -euo pipefail
cd "$(dirname "$0")"
HOST="${1:-<host>}"

if [ "$HOST" = "local" ]; then
  install -m 755 bin/bots "$HOME/.local/bin/bots"
  mkdir -p "$HOME/.herdr-bots/roles" && cp roles/*.md "$HOME/.herdr-bots/roles/"
else
  hc file write --on "$HOST" .local/bin/bots < bin/bots >/dev/null
  hc exec --on "$HOST" chmod 755 .local/bin/bots
  for f in roles/*.md; do hc file write --on "$HOST" ".herdr-bots/$f" < "$f" >/dev/null; done
fi
echo "CLI: bots on $HOST"

APP="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mkdir -p "$APP/mods/bots" && cp mods/bots/main.js mods/bots/mod.json "$APP/mods/bots/"
herdr-app check "$APP/mods/bots"
echo "Mod: herdr-app do tab.new '{\"mod\":\"bots\",\"name\":\"Bots\"}'"
