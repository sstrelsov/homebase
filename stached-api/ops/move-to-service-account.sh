#!/bin/bash
# Moves the live Stached game out of sstrelsov-personal's home into its own
# service account, _stached, and closes the people's homes to each other. It
# holds every root step of that move, so it's one command, from the checkout
# of the branch that brings it:
#
#   ssh -t personal-studio 'cd ~/dev/homebase && git fetch -q origin &&
#     git checkout -q stached-service-account && sudo stached-api/ops/move-to-service-account.sh'
#
# 1. Makes the account (scripts/service-account.sh) and its checkout, at the
#    commit yours is on. Nothing stops yet.
# 2. Stops the API (players see "Lost the signal" for about half a minute),
#    counts every table's rows, with a hash of their contents, dumps the
#    database into the account's backups, and stops the old Postgres.
# 3. Restores the dump into a new Postgres that belongs to the account, in
#    its home, and checks the counts and hashes match.
# 4. Copies the settings, puzzles, tunnel token, logs and backups into its
#    home, installs the daemons as it (install-daemons.sh), and waits for the
#    health URL, here and through Cloudflare.
#    If anything in 2-4 fails, it puts the old daemons back on the old
#    database, which it never changed, and the API comes back as it was.
# 5. Deletes the old copies from your home and sets the old database aside,
#    stopped, in /opt/homebrew/var/postgresql@17-before-_stached.
# 6. Closes /Users/sstrelsov-personal and /Users/sstrelsov-nxb (mode 700).
# 7. Checks, as the account, that it can't read either home or write
#    /opt/homebrew, and that the health URL answers.
# Safe to re-run: once moved, it skips to 6.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo." >&2; exit 1; }

ACCOUNT=_stached
OPERATOR=${SUDO_USER:?run it with sudo from sstrelsov-personal}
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
PG=/opt/homebrew/opt/postgresql@17/bin
HOMES="/Users/sstrelsov-personal /Users/sstrelsov-nxb"
LOCAL=http://127.0.0.1:3999/health
PUBLIC=https://api.spencerstrelsov.com/health
export PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin
cd /

say() { echo "[$(date +%T)] $*"; }
die() { echo "move: $*" >&2; exit 1; }
as_old() { sudo -u "$OPERATOR" "$@"; }
as_new() { sudo -u "$ACCOUNT" -H "$@"; }
healthy() { curl -sf --retry 40 --retry-delay 1 --retry-all-errors "$1" >/dev/null; }

# Every table's rows and a hash of its contents, one line each, in UTC and the
# C collation so both servers write them alike. Run with as_old or as_new.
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

move() {
  [ -s "$OLD_CONFIG/api.env" ] && [ -s "$OLD_CONFIG/tunnel-token" ] && [ -s "$OLD_CONFIG/puzzles.json" ] ||
    die "no live game in $OLD_CONFIG"
  [ -f "$OLD_DATA/PG_VERSION" ] || die "no database in $OLD_DATA"
  healthy "$LOCAL" || die "the API isn't healthy now; fix that first"

  say "1. The service account and its checkout"
  "$REPO/scripts/service-account.sh" "$ACCOUNT" "$OPERATOR"
  as_new install -d -m 750 "$HOME_DIR/.config" "$CONFIG" "$HOME_DIR/dev"
  as_new install -d -m 700 "$HOME_DIR/backups" "$BACKUPS"
  local branch commit
  branch=$(as_old git -C "$REPO" rev-parse --abbrev-ref HEAD)
  commit=$(as_old git -C "$REPO" rev-parse HEAD)
  rm -rf "$HOME_DIR/dev/homebase"
  as_new git clone -q https://github.com/sstrelsov/homebase.git "$HOME_DIR/dev/homebase"
  as_new git -C "$HOME_DIR/dev/homebase" checkout -q "$branch"
  [ "$(as_new git -C "$HOME_DIR/dev/homebase" rev-parse HEAD)" = "$commit" ] ||
    die "your checkout's $branch isn't what GitHub has: push or pull it first"

  # From here the API is down until the new one is healthy. Anything that
  # fails puts the old one back (on_exit, below).
  SAVED=$(mktemp -d)
  cp /Library/LaunchDaemons/me.strelsov.stached.*.plist "$SAVED/"
  STOPPED=1
  say "2. Stopping the API; dumping and counting the database"
  launchctl bootout system/me.strelsov.stached.api 2>/dev/null || true
  launchctl bootout system/me.strelsov.stached.backup 2>/dev/null || true
  local before dump
  before=$(counts as_old)
  dump=$BACKUPS/premove-$(date +%F-%H%M).sql.gz
  (umask 077 && as_old "$PG/pg_dump" -d stached | gzip >"$dump")
  chown "$ACCOUNT:$ACCOUNT" "$dump"
  gzip -dc "$dump" | tail -c 300 | grep -q "PostgreSQL database dump complete" || die "the dump is incomplete"
  # The API's role, with its password's hash, which the dump leaves out.
  as_old "$PG/pg_dumpall" --roles-only | grep -E '^(CREATE|ALTER) ROLE stached[ ;]' >"$SAVED/roles.sql"
  grep -q PASSWORD "$SAVED/roles.sql" || die "no password for the stached role"
  launchctl bootout system/me.strelsov.stached.postgres 2>/dev/null || true
  local tries=0
  while [ -e "$OLD_DATA/postmaster.pid" ]; do
    [ $((tries += 1)) -lt 150 ] || die "the old Postgres didn't stop"
    sleep 0.2
  done

  say "3. Restoring into the new Postgres, as $ACCOUNT"
  rm -rf "$DATA"
  as_new "$PG/initdb" -D "$DATA" --locale=en_US.UTF-8 -E UTF8 \
    --auth-local=peer --auth-host=scram-sha-256 >/dev/null
  as_new "$PG/pg_ctl" -D "$DATA" -l "$CONFIG/move-postgres.log" -w start >/dev/null
  as_new "$PG/psql" -d postgres -Xq -v ON_ERROR_STOP=1 <"$SAVED/roles.sql"
  as_new "$PG/createdb" -O stached stached
  gzip -dc "$dump" | as_new "$PG/psql" -d stached -Xq -v ON_ERROR_STOP=1 >/dev/null
  local after
  after=$(counts as_new)
  as_new "$PG/pg_ctl" -D "$DATA" -w stop -m fast >/dev/null
  echo "  table|rows (before = after)"
  cut -d'|' -f1,2 <<<"$before" | sed 's/^/  /'
  [ "$before" = "$after" ] || { echo "after:"; cut -d'|' -f1,2 <<<"$after"; die "the new database differs"; }

  say "4. Settings, puzzles, token, logs and backups; the daemons, as $ACCOUNT"
  cp -Rp "$OLD_CONFIG/." "$CONFIG/"
  cp -Rp "$OLD_BACKUPS/." "$BACKUPS/"
  chown -R "$ACCOUNT:$ACCOUNT" "$CONFIG" "$BACKUPS"
  local file
  while IFS= read -r file; do
    cmp -s "$file" "$CONFIG/${file#"$OLD_CONFIG/"}" || die "didn't copy $file"
  done < <(find "$OLD_CONFIG" -type f ! -name '*.log')
  while IFS= read -r file; do
    cmp -s "$file" "$BACKUPS/${file#"$OLD_BACKUPS/"}" || die "didn't copy $file"
  done < <(find "$OLD_BACKUPS" -type f)
  as_new sed -i '' "s|^PUZZLES_FILE=.*|PUZZLES_FILE=$CONFIG/puzzles.json|" "$CONFIG/api.env"
  as_new chmod 600 "$CONFIG/api.env"
  "$REPO/stached-api/ops/install-daemons.sh" "$ACCOUNT"
  healthy "$LOCAL" || die "the new API didn't come up: $CONFIG/me.strelsov.stached.api.log"
  healthy "$PUBLIC" || die "the API is up, but not through Cloudflare: $CONFIG/me.strelsov.stached.tunnel.log"
  STOPPED=""
  say "   The API is back, as $ACCOUNT."

  say "5. Deleting the old copies; setting the old database aside"
  rm -rf "$OLD_CONFIG" "$OLD_BACKUPS" "$SAVED"
  mv "$OLD_DATA" "$ASIDE"
}

# Puts the old daemons back on the old database, untouched, if the move
# stopped partway.
on_exit() {
  [ -n "${STOPPED:-}" ] || return 0
  set +e # every step, whatever fails
  echo "move: putting the old setup back" >&2
  local name
  for name in api tunnel backup postgres; do
    launchctl bootout "system/me.strelsov.stached.$name" 2>/dev/null || true
  done
  as_new "$PG/pg_ctl" -D "$DATA" -w stop -m fast >/dev/null 2>&1 || true
  # Its copies go aside, so the puzzle CLI can't publish to them.
  mv "$CONFIG" "$CONFIG.failed-$(date +%F-%H%M%S)"
  cp "$SAVED"/*.plist /Library/LaunchDaemons/
  for name in postgres api tunnel backup; do
    launchctl bootstrap system "/Library/LaunchDaemons/me.strelsov.stached.$name.plist" || true
  done
  if healthy "$LOCAL"; then
    echo "move: the old API is back; nothing was lost (the old database was never changed)" >&2
    echo "move: for the old puzzle CLI: git -C ~/dev/homebase checkout main" >&2
  else
    echo "move: the old API is NOT back: check launchctl print system/me.strelsov.stached.api" >&2
  fi
}
trap on_exit EXIT

main() {
  if [ -e "$ASIDE" ]; then
    say "Already moved; closing the homes and checking."
  else
    move
  fi

  say "6. Closing the people's homes to each other"
  chmod 700 $HOMES
  /bin/ls -ld $HOMES | sed 's/^/  /'

  say "7. Checking, as $ACCOUNT"
  local failed=""
  "$REPO/scripts/service-account.sh" --check "$ACCOUNT" || failed=1
  local name user
  for name in postgres api tunnel; do
    user=$(launchctl print "system/me.strelsov.stached.$name" 2>/dev/null | awk '/^\tusername = / {print $3}')
    [ "$user" = "$ACCOUNT" ] && echo "  ok    me.strelsov.stached.$name runs as $ACCOUNT" ||
      { echo "  FAIL  me.strelsov.stached.$name runs as ${user:-nobody}"; failed=1; }
  done
  healthy "$LOCAL" && echo "  ok    $LOCAL" || { echo "  FAIL  $LOCAL"; failed=1; }
  healthy "$PUBLIC" && echo "  ok    $PUBLIC" || { echo "  FAIL  $PUBLIC"; failed=1; }
  [ -z "$failed" ] || die "some checks failed (above)"
  say "Done."
}

main "$@"; exit
