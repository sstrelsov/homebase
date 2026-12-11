#!/bin/bash
# Installs Stached's LaunchDaemons on the Studio so Postgres, the API, the
# Cloudflare tunnel and the nightly backup start at boot with nobody logged in
# (a FileVault reboot leaves the Studio at the login window). They run as the
# service account named, made by scripts/service-account.sh, from its home:
# its checkout (dev/homebase), settings (.config/stached), Postgres data
# (.config/stached/pg) and backups (backups/stached). Their logs are in
# /Library/Logs/stached. The API's DATABASE_URL, in its api.env, goes
# through the data folder's socket:
#   postgres://stached@localhost/stached?path=<home>/.config/stached/pg/.s.PGSQL.5432
# Safe to re-run after changing this file:
#   ssh -t personal-studio 'sudo ~/dev/homebase/stached-api/ops/install-daemons.sh _stached'
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo." >&2; exit 1; }
. "$(dirname "$0")/launchd.sh"
cd /

U=${1:?"which account? sudo $0 _stached"}
H=$(dscl . -read "/Users/$U" NFSHomeDirectory | awk '{print $2}')
C=$H/.config/stached
PG=/opt/homebrew/opt/postgresql@17/bin
DATA=$C/pg
LOGS=/Library/Logs/stached
[ -f "$DATA/PG_VERSION" ] || { echo "No Postgres data in $DATA yet." >&2; exit 1; }

# launchd may open a job's log as root, so the account must not be able to
# swap its log for a link to a file only root may write. The logs sit in a
# folder of root's, which the account (and its group, the operator) may only
# read, and each is the account's to write.
install -d -m 750 -o root -g "$U" "$LOGS"

plist() { # label, program arguments (<string> lines), extra keys
  touch "$LOGS/$1.log"
  chown "$U:$U" "$LOGS/$1.log"
  chmod 640 "$LOGS/$1.log"
  cat >"/Library/LaunchDaemons/$1.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$1</string>
  <key>UserName</key><string>$U</string>
  <key>ProgramArguments</key>
  <array>
$2
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$PG:/opt/homebrew/bin:/usr/bin:/bin</string>
    <key>LC_ALL</key><string>en_US.UTF-8</string>
  </dict>
  <key>StandardOutPath</key><string>$LOGS/$1.log</string>
  <key>StandardErrorPath</key><string>$LOGS/$1.log</string>
$3
</dict>
</plist>
PLIST
  chown root:wheel "/Library/LaunchDaemons/$1.plist"
  chmod 644 "/Library/LaunchDaemons/$1.plist"
  plutil -lint -s "/Library/LaunchDaemons/$1.plist"
}

KEEP='  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>'

# Postgres stops last, once the API has let go of it.
for name in api tunnel backup postgres; do stop_daemon "me.strelsov.stached.$name"; done

# Postgres takes no TCP, where any account on the Mac could reach it, or take
# its port while it's down and ask the API for its password. A socket in /tmp
# could be taken the same way, and a lock file there keeps Postgres from
# starting at all. So it listens only on a socket in its data folder, which
# nobody else can enter, and its tools name that folder (-h $DATA). It lets in
# only the account, as itself (the superuser) or as stached, the API's role.
sudo -u "$U" tee "$DATA/pg_hba.conf" >/dev/null <<HBA
# Written by stached-api/ops/install-daemons.sh.
local all all peer map=$U
HBA
sudo -u "$U" tee "$DATA/pg_ident.conf" >/dev/null <<IDENT
# Written by stached-api/ops/install-daemons.sh.
$U $U $U
$U $U stached
IDENT
plist me.strelsov.stached.postgres \
"    <string>$PG/postgres</string>
    <string>-D</string><string>$DATA</string>
    <string>-c</string><string>listen_addresses=</string>
    <string>-c</string><string>unix_socket_directories=$DATA</string>" "$KEEP"

plist me.strelsov.stached.api \
"    <string>/opt/homebrew/bin/bun</string>
    <string>--env-file=$C/api.env</string>
    <string>server.ts</string>" "$KEEP
  <key>WorkingDirectory</key><string>$H/dev/homebase/stached-api</string>"

plist me.strelsov.stached.tunnel \
"    <string>/opt/homebrew/bin/cloudflared</string>
    <string>tunnel</string><string>--no-autoupdate</string><string>run</string>
    <string>--token-file</string><string>$C/tunnel-token</string>" "$KEEP"

# Nightly at 4am: dump the database (it holds the puzzle answers, so owner-only)
# and keep two weeks. Deploys' predeploy-*.sql.gz dumps land here too, and stay.
sudo -u "$U" install -d -m 700 "$H/backups/stached"
plist me.strelsov.stached.backup \
"    <string>/bin/bash</string><string>-c</string>
    <string>umask 077; set -o pipefail; pg_dump -h $DATA -d stached | gzip &gt; $H/backups/stached/stached-\$(date +%F).sql.gz &amp;&amp; find $H/backups/stached -name 'stached-*.sql.gz' -mtime +14 -delete</string>" \
'  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>4</integer><key>Minute</key><integer>0</integer></dict>'

for name in postgres api tunnel backup; do
  if [ "$name" = tunnel ] && [ ! -s "$C/tunnel-token" ]; then
    echo "skipped me.strelsov.stached.tunnel (no $C/tunnel-token yet)"
    continue
  fi
  start_daemon "/Library/LaunchDaemons/me.strelsov.stached.$name.plist"
  echo "started me.strelsov.stached.$name (as $U)"
done
