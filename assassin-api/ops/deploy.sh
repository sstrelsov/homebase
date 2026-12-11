#!/usr/bin/env bash
# Ships the party game on the Studio: `make deploy-27` runs this there (over
# SSH, as sstrelsov-personal) with the branch to deploy. As the service
# account that runs the game (_party27, set up by ops/install.sh), it copies
# the game, brings its checkout to the branch as it is on GitHub, builds the
# site there (the pages the game's port serves), and restarts the server,
# which applies any new migrations as it starts. Everything the service
# account runs is its own: you run commands as it, never its code as you.
set -euo pipefail

# All of it runs from main, on the last line: `make deploy-27` sends this on
# stdin, so bash has read every line before any runs.
main() {
  local branch=${1:?which branch?}
  # From / since it can't enter your home.
  cd /
  sudo -n -u _party27 -H /bin/bash -c "$(declare -f deploy); deploy $(printf %q "$branch")"
  curl -sf --retry 15 --retry-delay 1 --retry-all-errors http://127.0.0.1:3927/health
  curl -sf --retry 15 --retry-delay 1 --retry-all-errors -o /dev/null http://127.0.0.1:2727/27
  echo " healthy"
}

# As the service account: back up, update, build, and restart (launchd starts
# the server again as soon as it exits). The game's pages are missing for the
# minute the build takes.
deploy() { # <branch>
  set -euo pipefail
  export PATH=/opt/homebrew/bin:/usr/bin:/bin
  local repo=$HOME/dev/homebase config=$HOME/.config/party27 pid
  if [ -f "$config/game.sqlite" ]; then
    (umask 077 && sqlite3 "$config/game.sqlite" ".backup '$config/predeploy-$(date +%F-%H%M).sqlite'")
  fi
  git -C "$repo" fetch -q origin "$1"
  git -C "$repo" checkout -q --detach FETCH_HEAD
  git -C "$repo" log --oneline -1
  (cd "$repo" && bun install --frozen-lockfile >/dev/null && bun run build >/dev/null)
  pid=$(launchctl print system/me.strelsov.party27.api 2>/dev/null | awk '/^\tpid = / {print $3}' || true)
  [ -n "$pid" ] || return 0
  kill "$pid"
  while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
}

main "$@"
