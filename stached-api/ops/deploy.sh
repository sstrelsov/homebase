#!/usr/bin/env bash
# Ships the Stached API on the Studio: `make deploy-stached` runs this there
# (over SSH, as sstrelsov-personal) with the branch to deploy. It brings your
# checkout (~/dev/homebase, which runs the puzzle CLI) to that branch, then,
# as the service account that runs the API (_stached, scripts/service-account.sh),
# dumps the database, brings its checkout to the branch, and restarts the API,
# which applies any new migrations as it starts. Everything the service account
# runs is its own: you run commands as it, never its code as you.
set -euo pipefail

# All of it runs from main, on the last line: `make deploy-stached` sends this
# on stdin, so bash has read every line before any runs.
main() {
  local branch=${1:?which branch?}
  update ~/dev/homebase "$branch"
  # From / since it can't enter your home. It gets its own copy of update().
  cd /
  sudo -u _stached -H /bin/bash -c "$(declare -f update deploy); deploy $(printf %q "$branch")"
  curl -sf --retry 15 --retry-delay 1 --retry-all-errors http://127.0.0.1:3999/health
  echo " healthy"
}

# A checkout, at what the branch is on GitHub.
update() { # <checkout> <branch>
  git -C "$1" fetch -q origin
  git -C "$1" checkout -q "$2"
  git -C "$1" pull -q --ff-only
}

# As the service account: back up, update, and restart (launchd starts the API
# again as soon as it exits).
deploy() { # <branch>
  set -euo pipefail
  export PATH=/opt/homebrew/opt/postgresql@17/bin:/opt/homebrew/bin:/usr/bin:/bin
  (umask 077 && pg_dump -h "$HOME/.config/stached/pg" -d stached |
    gzip >"$HOME/backups/stached/predeploy-$(date +%F-%H%M).sql.gz")
  update "$HOME/dev/homebase" "$1"
  git -C "$HOME/dev/homebase" log --oneline -1
  # No pid means it isn't running, and launchd starts it on the new code.
  local job pid
  job=$(launchctl print system/me.strelsov.stached.api) ||
    { echo "deploy: launchd has no me.strelsov.stached.api to restart" >&2; return 1; }
  pid=$(awk '/^\tpid = / {print $3}' <<<"$job")
  [ -n "$pid" ] || return 0
  kill "$pid"
  while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
}

main "$@"
