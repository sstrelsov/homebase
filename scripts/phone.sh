#!/usr/bin/env bash
# `make phone`: play the site on your phone. Runs a throwaway Postgres, the
# Stached API, the party game's API (on a throwaway SQLite file), and the dev
# server, puts them behind Tailscale Serve (HTTPS, your tailnet only), and
# prints a QR code. Ctrl-C stops everything.
#
# `make phone-preview` (--preview) serves a production build instead, with its
# link-preview tags pointing at this Mac, so pasting the link into iMessage on
# the phone shows the real preview card.
#
# `make phone-live-data` (--live-data) starts from a copy of the live database
# and puzzles, pulled from the Studio, so the leaderboard and past games look
# real. It's still a throwaway copy: nothing you do reaches the live game.
#
# Each run makes its own push keys and writes the API's settings to
# .phone/api.env, so the puzzle CLI can drive it (STACHED_ENV=.phone/api.env
# scripts/stached …).
set -euo pipefail
cd "$(dirname "$0")/.."
PREVIEW=""
LIVE=""
for arg in "$@"; do
  case "$arg" in
    --preview) PREVIEW=1 ;;
    --live-data) LIVE=1 ;;
    *) echo "phone: unknown option $arg" >&2; exit 2 ;;
  esac
done

PG_PORT=5499
# vite.config.mts proxies /stached-api here. On the Studio the live API has
# 3999, so pick another there: STACHED_API_PORT=3998 make phone.
export STACHED_API_PORT="${STACHED_API_PORT:-3999}"
# The party game's two ports (the live game on the Studio has 3927 and 2727):
# vite.config.mts proxies /assassin-api to the website's and /api to the game's.
export ASSASSIN_API_PORT=3926 ASSASSIN_GAME_PORT=2726
WEB_PORT=5190
HTTPS_PORT=8443
DATA=.phone
# A local-only password and puzzle; the real ones live on the Studio. Point
# PUZZLES_FILE at a private copy to test a real puzzle.
PASSWORD="${STACHE_PASSWORD:-test}"
PUZZLES="${PUZZLES_FILE:-stached-api/puzzles.example.json}"
PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH"

for tool in bun node tailscale nc initdb pg_ctl createdb; do
  command -v "$tool" >/dev/null || { echo "phone: needs $tool" >&2; exit 1; }
done
if nc -z 127.0.0.1 "$STACHED_API_PORT" 2>/dev/null; then
  echo "phone: something already listens on :$STACHED_API_PORT (on the Studio, the live API)." >&2
  echo "       Pick another port with STACHED_API_PORT=3998." >&2
  exit 1
fi
for port in "$ASSASSIN_API_PORT" "$ASSASSIN_GAME_PORT"; do
  if nc -z 127.0.0.1 "$port" 2>/dev/null; then
    echo "phone: something already listens on :$port (another make phone run?)." >&2
    exit 1
  fi
done
if tailscale serve status --json 2>/dev/null | grep -q "\"$HTTPS_PORT\""; then
  echo "phone: Tailscale already serves :$HTTPS_PORT." >&2
  echo "       Free it with: tailscale serve --https=$HTTPS_PORT off" >&2
  exit 1
fi

host=$(tailscale status --self --json 2>/dev/null |
  bun -e 'console.log(JSON.parse(await Bun.stdin.text()).Self.DNSName.replace(/\.$/, ""))')
site="https://$host:$HTTPS_PORT"

cleanup() {
  kill $(jobs -p) 2>/dev/null || true
  tailscale serve --https="$HTTPS_PORT" off >/dev/null 2>&1 || true
  pg_ctl -D "$DATA/pg" stop -m fast >/dev/null 2>&1 || true
  rm -rf "${SOCKET:-}"
}
trap cleanup EXIT
# HUP too: closing its terminal cleans up like Ctrl-C.
trap 'exit 130' INT TERM HUP

# A fresh database every run, so everyone gets a new try at the puzzle. It
# listens only on a socket in a folder only you can open: on TCP any account
# on this Mac could log in as its superuser, which runs programs as you (on
# the Studio, the live game's service account too). The folder is a short
# temp one, since a socket's path has a length limit.
rm -rf "$DATA" && mkdir -p "$DATA" && chmod 700 "$DATA"
SOCKET=$(mktemp -d)
initdb -D "$DATA/pg" -U postgres --auth=trust >/dev/null
pg_ctl -D "$DATA/pg" -l "$DATA/postgres.log" -w \
  -o "-p $PG_PORT -k '$SOCKET' -c listen_addresses=''" start >/dev/null
createdb -h "$SOCKET" -p "$PG_PORT" -U postgres stached

if [ -z "$LIVE" ]; then
  # A copy, so publishing with the puzzle CLI never touches the original.
  cp "$PUZZLES" "$DATA/puzzles.json"
else
  # The copy includes the puzzle answers, so it stays in the owner-only .phone
  # folder, which the next run deletes. It leaves out the push subscriptions:
  # a copy never pushes to real players, and their keys never leave the Studio.
  echo "phone: copying the live database and puzzles from the Studio"
  # Both belong to the Stached service account there, so it reads them.
  ssh -o BatchMode=yes personal-studio \
    'set -o pipefail; cd / && sudo -u _stached /opt/homebrew/opt/postgresql@17/bin/pg_dump -h /Users/_stached/.config/stached/pg -d stached --exclude-table-data=push_subscriptions | gzip' >"$DATA/live.sql.gz"
  ssh -o BatchMode=yes personal-studio \
    'cd / && sudo -u _stached cat /Users/_stached/.config/stached/puzzles.json' >"$DATA/puzzles.json"
  psql -q -h "$SOCKET" -p "$PG_PORT" -U postgres -c "create role stached login"
  gunzip -c "$DATA/live.sql.gz" |
    psql -q -h "$SOCKET" -p "$PG_PORT" -U postgres -v ON_ERROR_STOP=1 -d stached >/dev/null
fi

# The API's settings, which the puzzle CLI reads too. Fresh push keys every
# run, so a browser's old subscription renews itself on the next visit.
(umask 077 && cat >"$DATA/api.env") <<ENV
DATABASE_URL=postgres://postgres@localhost:$PG_PORT/stached?path=$SOCKET/.s.PGSQL.$PG_PORT
STACHE_PASSWORD=$PASSWORD
ADMIN_NAME=admin
ADMIN_PASSWORD=admin
SESSION_SECRET=phone
PUZZLES_FILE=$PWD/$DATA/puzzles.json
ALLOWED_ORIGINS=http://localhost:$WEB_PORT
HOST=127.0.0.1
PORT=$STACHED_API_PORT
ANNOUNCE_AT=00:00
$(bun stached-api/cli.ts vapid-keys)
ENV
# Sourced, not --env-file, so these win over anything set in your shell.
(cd stached-api && set -a && . "../$DATA/api.env" && exec bun server.ts) &
# The party game at /27: a fresh game every run, host password admin. Its
# game port stays on loopback; Tailscale Serve reaches it through Vite.
rm -f "$DATA"/assassin.sqlite*
(cd assassin-api && DATABASE_FILE="../$DATA/assassin.sqlite" ADMIN_PASSWORD=admin \
  ALLOWED_ORIGINS="http://localhost:$WEB_PORT" PORT="$ASSASSIN_API_PORT" \
  GAME_PORT="$ASSASSIN_GAME_PORT" GAME_HOST=127.0.0.1 exec bun server.ts) &
if [ -n "$PREVIEW" ]; then
  echo "phone: building with link previews pointing at $site"
  STACHED_SITE="$site" VITE_STACHED_API=/stached-api VITE_ASSASSIN_API=/assassin-api \
    bun run build >/dev/null
  node_modules/.bin/vite preview --host 127.0.0.1 --port "$WEB_PORT" --strictPort &
else
  node_modules/.bin/vite --host 127.0.0.1 --port "$WEB_PORT" --strictPort --logLevel warn &
fi

tailscale serve --bg --https="$HTTPS_PORT" "http://127.0.0.1:$WEB_PORT" >/dev/null 2>&1
# GitHub Pages serves the copy with link-preview tags at /stached/.
url="$site/stached${PREVIEW:+/}"

sleep 2
echo
bunx qrcode --small "$url"
echo "  $url"
echo "  Tailscale on, password $PASSWORD (admin page: name admin, password admin). Ctrl-C to stop."
echo "  Puzzle CLI on this run: STACHED_ENV=$DATA/api.env scripts/stached list"
echo "  Party game: $site/27, host page $site/27/host (password admin), TV $site/27/tv"
wait
