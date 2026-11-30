#!/usr/bin/env bash
# Install herdr-bots: the CLI and role templates on the host, the mod in this Herdr app.
#   ./install.sh [host]   host: a machine from `hc machine ls`, or "local" for this machine.
#                         Without it, BOTS_HOST from config.sh (see config.example.sh).
set -euo pipefail
cd "$(dirname "$0")"
[ -f config.sh ] && . ./config.sh
HOST="${1:-${BOTS_HOST:-}}"
[ -n "$HOST" ] || { echo "No host: ./install.sh <host>, or set BOTS_HOST in config.sh" >&2; exit 1; }

if [ "$HOST" = "local" ]; then
  install -m 755 bin/bots "$HOME/.local/bin/bots"
  mkdir -p "$HOME/.herdr-bots/roles" && cp roles/*.md "$HOME/.herdr-bots/roles/"
else
  hc file write --on "$HOST" .local/bin/bots < bin/bots >/dev/null
  hc exec --on "$HOST" chmod 755 .local/bin/bots
  for f in roles/*.md; do hc file write --on "$HOST" ".herdr-bots/$f" < "$f" >/dev/null; done
fi
echo "CLI: bots on $HOST"

# The mod finds the host in its installed config.json (shared "bots.host" overrides it).
APP="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
MOD_HOST="$HOST"; [ "$HOST" = "local" ] && MOD_HOST=""
mkdir -p "$APP/mods/bots" && cp mods/bots/main.js mods/bots/mod.json "$APP/mods/bots/"
printf '{"host": "%s"}\n' "$MOD_HOST" > "$APP/mods/bots/config.json"
herdr-app check "$APP/mods/bots"
echo "Mod: herdr-app do tab.new '{\"mod\":\"bots\",\"name\":\"Bots\"}'"
