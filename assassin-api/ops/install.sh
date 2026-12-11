#!/bin/bash
# Sets up the party game on the Studio as its own service account, so it
# starts at boot with nobody logged in. It makes the account with
# scripts/service-account.sh, clones this repo into the account's home at the
# branch named, writes the game's settings once, and installs and starts the LaunchDaemon, which
# logs to /Library/Logs/party27. Safe to re-run: it keeps the settings and the
# game. Run it from a checkout the operator owns, never the account's:
#   ssh -t personal-studio 'sudo ~/dev/homebase-party27/assassin-api/ops/install.sh _party27 party-27'
# Then `make deploy-27` (no root) builds the game's pages and restarts it.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo." >&2; exit 1; }
HERE=$(cd "$(dirname "$0")/../.." && pwd)
# stop_daemon and start_daemon, shared with Stached's daemons.
. "$HERE/stached-api/ops/launchd.sh"
cd /

U=${1:?"which account? sudo $0 _party27 [branch]"}
BRANCH=${2:-main}
REPO_URL=https://github.com/sstrelsov/homebase.git
LABEL=me.strelsov.party27.api
PORT=3927      # the website's, on loopback, behind the tunnel
GAME_PORT=2727 # the game's, on the home network
LOGS=/Library/Logs/party27

"$HERE/scripts/service-account.sh" "$U"
H=$(dscl . -read "/Users/$U" NFSHomeDirectory | awk '{print $2}')
C=$H/.config/party27
REPO=$H/dev/homebase
as() { sudo -H -u "$U" "$@"; }

# Its own clone, from GitHub: the repo is public, so the account needs no keys.
[ -d "$REPO/.git" ] || as git clone -q "$REPO_URL" "$REPO"
as git -C "$REPO" fetch -q origin "$BRANCH"
as git -C "$REPO" checkout -q --detach FETCH_HEAD
as git -C "$REPO" log --oneline -1

# Its settings, once. Only the account reads them. The host password is
# Spencer's pick, "admin": the host page answers only on the home Wi-Fi and
# the tailnet (server.ts), never through the tunnel.
as install -d -m 700 "$C"
if [ ! -f "$C/api.env" ]; then
  printf '%s\n' \
    "DATABASE_FILE=$C/game.sqlite" \
    "ADMIN_PASSWORD=admin" \
    "ALLOWED_ORIGINS=https://spencerstrelsov.com,https://www.spencerstrelsov.com" \
    "PORT=$PORT" \
    "GAME_PORT=$GAME_PORT" \
    "SITE_DIR=$REPO/build" | as tee "$C/api.env" >/dev/null
  as chmod 600 "$C/api.env"
  echo "wrote $C/api.env"
fi

# launchd may open a job's log as root, so the account must not be able to
# swap its log for a link to a file only root may write. The log sits in a
# folder of root's, which the account (and its group, the operator) may only
# read, and it's the account's to write.
install -d -m 750 -o root -g "$U" "$LOGS"
touch "$LOGS/$LABEL.log"
chown "$U:$U" "$LOGS/$LABEL.log"
chmod 640 "$LOGS/$LABEL.log"

PLIST=/Library/LaunchDaemons/$LABEL.plist
stop_daemon "$LABEL"
cat >"$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>UserName</key><string>$U</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/bun</string>
    <string>--env-file=$C/api.env</string>
    <string>server.ts</string>
  </array>
  <key>WorkingDirectory</key><string>$REPO/assassin-api</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key><string>$H</string>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin</string>
    <key>LC_ALL</key><string>en_US.UTF-8</string>
  </dict>
  <key>StandardOutPath</key><string>$LOGS/$LABEL.log</string>
  <key>StandardErrorPath</key><string>$LOGS/$LABEL.log</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
</dict>
</plist>
PLIST
chown root:wheel "$PLIST"
chmod 644 "$PLIST"
plutil -lint -s "$PLIST"
start_daemon "$PLIST"
echo "started $LABEL (as $U)"

for _ in $(seq 20); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null &&
    curl -sf "http://127.0.0.1:$GAME_PORT/api/health" >/dev/null; then
    echo "healthy on 127.0.0.1:$PORT and *:$GAME_PORT"
    exit 0
  fi
  sleep 1
done
echo "not answering; see $LOGS/$LABEL.log" >&2
exit 1
