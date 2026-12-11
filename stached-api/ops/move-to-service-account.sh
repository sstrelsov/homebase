#!/bin/bash
# Moves the live Stached game out of sstrelsov-personal's home into its own
# service account, _stached, and closes the people's homes to each other. It
# holds every root step of that move, so it's one command, run from your
# checkout of the branch that brings it, in tmux so a dropped connection
# can't cut it short (`ssh -t personal-studio tmux attach -t stached-move`
# gets back to it):
#
#   ssh -t personal-studio 'tmux new -s stached-move "cd ~/dev/homebase &&
#     git fetch -q origin && git checkout -q stached-service-account &&
#     git pull -q --ff-only && sudo stached-api/ops/move-to-service-account.sh;
#     echo Press Enter to close.; read -r _"'
#
# 1. Makes the account (scripts/service-account.sh) and its checkout, at the
#    commit yours is on. Nothing stops yet.
# 2. Stops the API (players see "Lost the signal" for about half a minute),
#    counts every table's rows, with a hash of their contents, dumps the
#    database into the account's backups, and stops the old Postgres.
# 3. Restores the dump into a new Postgres that belongs to the account, in
#    its home, and checks the counts and hashes match.
# 4. Copies the settings, puzzles, tunnel token, backups and old logs into
#    its home, points the API at the new Postgres's private socket, installs
#    the daemons as the account (install-daemons.sh, which logs to
#    /Library/Logs/stached), and waits for the health URL, here and through
#    Cloudflare.
#    If anything in 2-4 fails, or the run is interrupted, it puts the old
#    daemons back on the old database, which it never changed, and the API
#    comes back as it was.
# 5. Sets the old database aside, stopped, in
#    /opt/homebrew/var/postgresql@17-before-_stached, and deletes the old
#    copies from your home.
# 6. Closes /Users/sstrelsov-personal and /Users/sstrelsov-nxb (mode 700).
# 7. Checks, as the account, that it can't read either home or write
#    /opt/homebrew, that Postgres takes no TCP, and that the health URL
#    answers.
# Safe to re-run: once the daemons run as the account, it does only 5-7.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo." >&2; exit 1; }
. "$(dirname "$0")/launchd.sh"

ACCOUNT=_stached
# The game moves out of this account's home, and step 5 deletes what's left
# there, so it's always this account's, never whoever ran sudo.
OPERATOR=sstrelsov-personal
[ "${SUDO_USER:-}" = "$OPERATOR" ] || { echo "move: run it with sudo from $OPERATOR" >&2; exit 1; }
REPO=$(cd "$(dirname "$0")/../.." && pwd)
OLD_HOME=$(dscl . -read "/Users/$OPERATOR" NFSHomeDirectory | awk '{print $2}')
OLD_CONFIG=$OLD_HOME/.config/stached
OLD_BACKUPS=$OLD_HOME/backups/stached
OLD_DATA=/opt/homebrew/var/postgresql@17
ASIDE=$OLD_DATA-before-$ACCOUNT
HOME_DIR=/Users/$ACCOUNT
CONFIG=$HOME_DIR/.config/stached
BACKUPS=$HOME_DIR/backups/stached
DATA=$CONFIG/pg
DATABASE_URL=postgres://stached@localhost/stached?path=$DATA/.s.PGSQL.5432
PG=/opt/homebrew/opt/postgresql@17/bin
DAEMONS=/Library/LaunchDaemons
HOMES="/Users/sstrelsov-personal /Users/sstrelsov-nxb"
LOCAL=http://127.0.0.1:3999/health
PUBLIC=https://api.spencerstrelsov.com/health
export PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin
cd /

say() { echo "[$(date +%T)] $*"; }
die() { echo "move: $*" >&2; exit 1; }
as_old() { sudo -u "$OPERATOR" "$@"; }
# Everything in the account's home is written as the account, so root never
# follows a link the account could have made.
as_new() { sudo -u "$ACCOUNT" -H "$@"; }
healthy() { curl -sf --retry 40 --retry-delay 1 --retry-all-errors "$1" >/dev/null; }
api_user() { /usr/libexec/PlistBuddy -c 'Print :UserName' "$DAEMONS/me.strelsov.stached.api.plist" 2>/dev/null || true; }

# Every table's rows and a hash of its contents, one line each, in UTC and the
# C collation so both servers write them alike. Takes the command to run psql
# with: as_old for the old server, on /tmp; as_new, with its socket, for the new.
counts() {
  "$@" "$PG/psql" -d stached -XAtq -v ON_ERROR_STOP=1 <<'SQL'
set timezone to 'UTC';
select format(
  'select %L, count(*), md5(coalesce(string_agg(t::text, E''\n'' order by t::text collate "C"), '''')) from %I.%I t',
  schemaname || '.' || tablename, schemaname, tablename)
from pg_tables where schemaname not in ('pg_catalog', 'information_schema')
order by 1 \gexec
SQL
}

# A folder's files, with their modes, written by the account, and checked.
# Logs still being written may differ.
copy() { # <from> <to>
  tar --no-xattrs --no-mac-metadata --no-acls -C "$1" -cf - . | as_new tar -C "$2" -xpf -
  local file
  while IFS= read -r file; do
    cmp -s "$file" "$2/${file#"$1/"}" || die "didn't copy $file"
  done < <(find "$1" -type f ! -name '*.log')
}

move() {
  [ -s "$OLD_CONFIG/api.env" ] && [ -s "$OLD_CONFIG/tunnel-token" ] && [ -s "$OLD_CONFIG/puzzles.json" ] ||
    die "no live game in $OLD_CONFIG"
  [ -f "$OLD_DATA/PG_VERSION" ] || die "no database in $OLD_DATA"
  [ "$(as_old "$PG/psql" -d postgres -XAtc 'select string_agg(datname, $$ $$ order by datname) from pg_database where not datistemplate')" = "postgres stached" ] ||
    die "the old Postgres holds more than the stached database"
  healthy "$LOCAL" && healthy "$PUBLIC" || die "the API isn't healthy now ($LOCAL, $PUBLIC); fix that first"

  say "1. The service account and its checkout"
  "$REPO/scripts/service-account.sh" "$ACCOUNT" "$OPERATOR"
  as_new install -d -m 750 "$HOME_DIR/.config" "$CONFIG" "$HOME_DIR/dev"
  as_new install -d -m 700 "$HOME_DIR/backups" "$BACKUPS"
  local branch commit
  branch=$(as_old git -C "$REPO" rev-parse --abbrev-ref HEAD)
  commit=$(as_old git -C "$REPO" rev-parse HEAD)
  as_new rm -rf "$HOME_DIR/dev/homebase"
  as_new git clone -q https://github.com/sstrelsov/homebase.git "$HOME_DIR/dev/homebase"
  as_new git -C "$HOME_DIR/dev/homebase" checkout -q "$branch"
  [ "$(as_new git -C "$HOME_DIR/dev/homebase" rev-parse HEAD)" = "$commit" ] ||
    die "your checkout's $branch isn't what GitHub has: push or pull it first"

  # From here the API is down until the new one is healthy. A failure or an
  # interruption puts the old one back (on_exit, below).
  SAVED=$(mktemp -d /tmp/stached-move.XXXXXX)
  cp "$DAEMONS"/me.strelsov.stached.*.plist "$SAVED/"
  STOPPED=1
  say "2. Stopping the API; counting and dumping the database"
  stop_daemon me.strelsov.stached.api
  stop_daemon me.strelsov.stached.backup
  local before dump
  before=$(counts as_old)
  dump=$BACKUPS/premove-$(date +%F-%H%M).sql.gz
  as_old "$PG/pg_dump" -d stached | gzip | as_new sh -c 'umask 077 && cat >"$1"' _ "$dump"
  [[ "$(as_new gzip -dc "$dump" | tail -c 300)" == *"PostgreSQL database dump complete"* ]] ||
    die "the dump is incomplete"
  stop_daemon me.strelsov.stached.postgres
  local tries=0
  while [ -e "$OLD_DATA/postmaster.pid" ]; do
    [ $((tries += 1)) -le 150 ] || die "the old Postgres didn't stop"
    sleep 0.2
  done

  say "3. Restoring into the new Postgres, as $ACCOUNT"
  as_new rm -rf "$DATA"
  as_new "$PG/initdb" -D "$DATA" --locale=en_US.UTF-8 -E UTF8 \
    --auth-local=peer --auth-host=scram-sha-256 >/dev/null
  # On its private socket only, as the daemon runs it (install-daemons.sh).
  as_new "$PG/pg_ctl" -D "$DATA" -l "$CONFIG/move-postgres.log" \
    -o "-c listen_addresses='' -k '$DATA'" -w start >/dev/null
  # The API's role, which owns its tables. It signs in through the private
  # socket, as the account, so it needs no password (install-daemons.sh).
  as_new "$PG/createuser" -h "$DATA" stached
  as_new "$PG/createdb" -h "$DATA" -O stached stached
  as_new gzip -dc "$dump" | as_new "$PG/psql" -h "$DATA" -d stached -Xq -v ON_ERROR_STOP=1 >/dev/null
  local after
  after=$(counts as_new env PGHOST="$DATA")
  as_new "$PG/pg_ctl" -D "$DATA" -w stop -m fast >/dev/null
  echo "  table|rows, the same before and after"
  cut -d'|' -f1,2 <<<"$before" | sed 's/^/  /'
  [ "$before" = "$after" ] || { echo "after:"; cut -d'|' -f1,2 <<<"$after"; die "the new database differs"; }

  say "4. Settings, puzzles, token, logs and backups; the daemons, as $ACCOUNT"
  copy "$OLD_CONFIG" "$CONFIG"
  copy "$OLD_BACKUPS" "$BACKUPS"
  as_new chmod 750 "$CONFIG"
  # Kept for their history: the daemons now log to /Library/Logs/stached.
  as_new mkdir -p "$CONFIG/old-logs"
  as_new find "$CONFIG" -maxdepth 1 -name '*.log' -exec mv {} "$CONFIG/old-logs/" \;
  as_new sed -i '' -e "s|^PUZZLES_FILE=.*|PUZZLES_FILE=$CONFIG/puzzles.json|" \
    -e "s|^DATABASE_URL=.*|DATABASE_URL=$DATABASE_URL|" "$CONFIG/api.env"
  as_new chmod 600 "$CONFIG/api.env"
  as_new grep -qxF "PUZZLES_FILE=$CONFIG/puzzles.json" "$CONFIG/api.env" || die "api.env has no PUZZLES_FILE"
  as_new grep -qxF "DATABASE_URL=$DATABASE_URL" "$CONFIG/api.env" || die "api.env has no DATABASE_URL"
  ! as_new grep -qF "$OLD_HOME" "$CONFIG/api.env" || die "api.env still names $OLD_HOME"
  "$REPO/stached-api/ops/install-daemons.sh" "$ACCOUNT"
  healthy "$LOCAL" || die "the new API didn't come up: /Library/Logs/stached/me.strelsov.stached.api.log"
  healthy "$PUBLIC" || die "the new API is up, but not through Cloudflare: /Library/Logs/stached/me.strelsov.stached.tunnel.log"
  STOPPED=""
  rm -rf "$SAVED"
  say "   The API is back, as $ACCOUNT."
}

# Once the daemons run as the account: the old database goes aside, then the
# old copies, which step 4 checked, go.
finish() {
  say "5. Setting the old database aside; deleting the old copies"
  if [ -d "$OLD_DATA" ] && [ ! -e "$ASIDE" ]; then
    [ ! -e "$OLD_DATA/postmaster.pid" ] || die "a Postgres still runs on $OLD_DATA"
    mv "$OLD_DATA" "$ASIDE"
  fi
  rm -rf "$OLD_CONFIG" "$OLD_BACKUPS"
}

# Puts the old daemons back on the old database, untouched, if the move
# stopped partway, and lets nothing interrupt that.
on_exit() {
  [ -n "${STOPPED:-}" ] || return 0
  trap '' INT HUP TERM
  set +e
  echo "move: putting the old setup back" >&2
  local name failed
  for name in api tunnel backup postgres; do stop_daemon "me.strelsov.stached.$name"; done
  as_new "$PG/pg_ctl" -D "$DATA" -w stop -m fast >/dev/null 2>&1
  # The new copies go aside, so the puzzle CLI can't publish to them.
  failed=$CONFIG.failed-$(date +%F-%H%M%S)
  as_new mv "$CONFIG" "$failed"
  cp "$SAVED"/*.plist "$DAEMONS/"
  for name in postgres api tunnel backup; do start_daemon "$DAEMONS/me.strelsov.stached.$name.plist"; done
  echo "move: the new setup's files and database are in $failed, its logs in /Library/Logs/stached; the old plists in $SAVED" >&2
  if healthy "$LOCAL" && healthy "$PUBLIC"; then
    echo "move: the old API is back, here and through Cloudflare, on the old database, which the move never changed." >&2
    echo "move: if the new API served anyone before this, their games are in $failed/pg." >&2
    echo "move: for the old puzzle CLI: git -C ~/dev/homebase checkout main" >&2
  else
    echo "move: the old API is NOT back: check launchctl print system/me.strelsov.stached.api" >&2
  fi
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 129' HUP
trap 'exit 143' TERM

main() {
  case "$(api_user)" in
    "$ACCOUNT") say "Already moved: the API runs as $ACCOUNT." ;;
    "$OPERATOR") move ;;
    *) die "the API's daemon runs as '$(api_user)', neither $OPERATOR nor $ACCOUNT" ;;
  esac
  finish

  say "6. Closing the people's homes to each other"
  chmod 700 $HOMES
  /bin/ls -ld $HOMES | sed 's/^/  /'

  say "7. Checking, as $ACCOUNT"
  local failed="" name user
  "$REPO/scripts/service-account.sh" --check "$ACCOUNT" || failed=1
  for name in postgres api tunnel; do
    user=$(launchctl print "system/me.strelsov.stached.$name" 2>/dev/null | awk '/^\tusername = / {print $3}' || true)
    if [ "$user" = "$ACCOUNT" ]; then
      echo "  ok    me.strelsov.stached.$name runs as $ACCOUNT"
    else
      echo "  FAIL  me.strelsov.stached.$name runs as ${user:-nothing}"
      failed=1
    fi
  done
  if [ -z "$(lsof -nP -a -u "$ACCOUNT" -c postgres -iTCP -sTCP:LISTEN -t || true)" ]; then
    echo "  ok    its Postgres takes no TCP (sockets only)"
  else
    echo "  FAIL  its Postgres listens on TCP"
    failed=1
  fi
  healthy "$LOCAL" && echo "  ok    $LOCAL" || { echo "  FAIL  $LOCAL"; failed=1; }
  healthy "$PUBLIC" && echo "  ok    $PUBLIC" || { echo "  FAIL  $PUBLIC"; failed=1; }
  [ -z "$failed" ] || die "some checks failed (above)"
  say "Done."
}

main "$@"; exit
