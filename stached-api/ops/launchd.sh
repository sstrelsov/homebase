# Stops and starts LaunchDaemons reliably, for install-daemons.sh and
# move-to-service-account.sh to source: `launchctl bootout` can return before
# the job has exited, and a bootstrap right after it can fail with
# "Input/output error".

# Stops a daemon, if it's loaded, and waits until launchd has let go of it.
stop_daemon() { # <label>
  launchctl bootout "system/$1" 2>/dev/null || true
  local tries=0
  while launchctl print "system/$1" >/dev/null 2>&1; do
    [ $((tries += 1)) -le 150 ] || { echo "$1 didn't stop" >&2; return 1; }
    sleep 0.2
  done
}

# Starts a daemon from its plist, trying again while launchd is still busy.
start_daemon() { # <plist>
  local tries
  for tries in 1 2 3 4; do
    launchctl bootstrap system "$1" 2>/dev/null && return 0
    sleep 2
  done
  launchctl bootstrap system "$1"
}
