#!/bin/bash
# Makes a hidden macOS service account for a public service on this Mac, so a
# bug in the service reaches only what the account owns. The account has no
# admin rights, no password, no SSH login and no keys, and it can't read the
# people's homes or write /opt/homebrew.
#
# Its home, /Users/<name>, belongs to it and its own group, and only that
# group may read it. The operator (whoever ran sudo, unless named) joins the
# group to read the service's files, and may run any command as the account
# without a password (`sudo -u <name> …`) for deploys and tools. Higher trust
# may read and run as lower trust, never the reverse: the operator never runs
# the account's code as itself.
#
# Safe to re-run. It ends with a check, which also runs alone:
#   sudo scripts/service-account.sh _stached [operator]
#   sudo scripts/service-account.sh --check _stached
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo." >&2; exit 1; }
cd /

# A free UID that's also a free GID. Below 500 hides it from the login window;
# Apple's own role accounts take 200-400 and some of the 400s, so start high.
free_id() {
  local id
  for id in $(seq 470 499); do
    if ! dscl . -list /Users UniqueID | awk '{print $2}' | grep -qx "$id" &&
      ! dscl . -list /Groups PrimaryGroupID | awk '{print $2}' | grep -qx "$id"; then
      echo "$id"
      return
    fi
  done
  echo "service-account: no free ID in 470-499" >&2
  exit 1
}

make_account() { # <name> <operator>
  local name=$1 operator=$2 home=/Users/$1 id
  id -u "$operator" >/dev/null
  if ! dscl . -read "/Groups/$name" >/dev/null 2>&1; then
    id=$(free_id)
    dscl . -create "/Groups/$name" PrimaryGroupID "$id"
    dscl . -create "/Groups/$name" RealName "$name service"
    dscl . -create "/Groups/$name" Password '*'
  fi
  if ! dscl . -read "/Users/$name" >/dev/null 2>&1; then
    id=$(dscl . -read "/Groups/$name" PrimaryGroupID | awk '{print $2}')
    if dscl . -list /Users UniqueID | awk '{print $2}' | grep -qx "$id"; then
      echo "service-account: UID $id, the $name group's ID, is taken" >&2
      exit 1
    fi
    # Password * and no AuthenticationAuthority: nothing can sign in as it.
    dscl . -create "/Users/$name" UniqueID "$id"
    dscl . -create "/Users/$name" PrimaryGroupID "$id"
    dscl . -create "/Users/$name" UserShell /usr/bin/false
    dscl . -create "/Users/$name" NFSHomeDirectory "$home"
    dscl . -create "/Users/$name" RealName "$name service"
    dscl . -create "/Users/$name" Password '*'
    dscl . -create "/Users/$name" IsHidden 1
    echo "made $name (UID and GID $id)"
  fi
  install -d -m 750 -o "$name" -g "$name" "$home"
  dseditgroup -o edit -a "$operator" -t user "$name"

  local rule tmp
  rule="$operator ALL=($name) NOPASSWD: ALL"
  tmp=$(mktemp)
  printf '# %s may run anything as the %s service account (scripts/service-account.sh).\n%s\n' \
    "$operator" "$name" "$rule" >"$tmp"
  visudo -cqf "$tmp"
  install -m 440 -o root -g wheel "$tmp" "/etc/sudoers.d/$name"
  rm -f "$tmp"
  [[ "$(sudo -l -U "$operator")" == *"($name) NOPASSWD: ALL"* ]] ||
    { echo "service-account: sudo doesn't read /etc/sudoers.d" >&2; exit 1; }
  echo "$operator runs as $name (sudo -u $name) and reads its home"
}

# Proves, as the account itself, what it can't do. Fails if anything's off.
check() { # <name>
  local name=$1 home=/Users/$1 failed="" dir
  ok() { echo "  ok    $1"; }
  bad() { echo "  FAIL  $1"; failed=1; }
  as() { sudo -u "$name" "$@" >/dev/null 2>&1; }
  member() { [[ "$(dsmemberutil checkmembership -U "$name" -G "$1" 2>&1)" == *"is a member"* ]]; }

  echo "Checking $name:"
  id -u "$name" >/dev/null 2>&1 || { bad "no account $name"; return 1; }
  # The can'ts below mean nothing unless it can run commands at all.
  as /usr/bin/true && ok "runs commands (sudo -u $name)" || { bad "can't run commands as $name"; return 1; }
  [ "$(dscl . -read "/Users/$name" NFSHomeDirectory | awk '{print $2}')" = "$home" ] &&
    [ "$(stat -f '%Su:%Sg %Lp' "$home")" = "$name:$name 750" ] &&
    ok "home $home, its own, mode 750" || bad "home isn't $home, owned by $name, mode 750"
  [ "$(id -u "$name")" -lt 500 ] && ok "hidden (UID $(id -u "$name"))" || bad "UID 500 or more shows at login"
  member admin && bad "is an admin" || ok "not an admin"
  [[ "$(sudo -l -U "$name" 2>&1)" == *"not allowed"* ]] && ok "no sudo" || bad "may use sudo"
  # dscl says "No such key" on stderr, and exits 0, for a missing one.
  if [ -n "$(dscl . -read "/Users/$name" AuthenticationAuthority ShadowHashData 2>/dev/null)" ] ||
    [ "$(dscl . -read "/Users/$name" Password | awk '{print $2}')" != "*" ]; then
    bad "has a password"
  else
    ok "no password"
  fi
  [ "$(dscl . -read "/Users/$name" UserShell | awk '{print $2}')" = /usr/bin/false ] &&
    ok "no login shell (/usr/bin/false)" || bad "has a login shell"
  if dscl . -read /Groups/com.apple.access_ssh >/dev/null 2>&1; then
    member com.apple.access_ssh && bad "allowed to SSH in" || ok "not allowed to SSH in (Remote Login)"
  fi
  [ -e "$home/.ssh" ] && bad "has $home/.ssh" || ok "no SSH keys"
  [ -e "$home/Library/Keychains" ] && bad "has a keychain" || ok "no keychain"

  # Every person's home: people have UIDs from 500.
  for dir in /Users/*/; do
    dir=${dir%/}
    [ "$(stat -f %u "$dir")" -ge 500 ] || continue
    if as /bin/ls "$dir" || as /bin/sh -c 'cd "$1"' _ "$dir"; then
      bad "can read $dir"
    else
      ok "can't read $dir"
    fi
  done

  if as /usr/bin/touch /opt/homebrew/.service-account-check; then
    rm -f /opt/homebrew/.service-account-check
    bad "can write /opt/homebrew"
  else
    ok "can't write /opt/homebrew"
  fi
  # Nothing deeper in it is writable by everyone (the admin group's ACL is
  # covered: it's not an admin).
  [ -z "$(find /opt/homebrew ! -type l -perm -0002 -print -quit)" ] &&
    ok "nothing in /opt/homebrew is writable by everyone" ||
    bad "something in /opt/homebrew is writable by everyone"

  [ -z "$failed" ]
}

if [ "${1:-}" = --check ]; then
  check "${2:?which account?}"
  exit
fi
name=${1:?"usage: sudo $0 _name [operator], or --check _name"}
[[ "$name" =~ ^_[a-z0-9]+$ ]] || { echo "service-account: name it like _stached" >&2; exit 1; }
make_account "$name" "${2:-${SUDO_USER:?run it with sudo from the operator account, or name the operator}}"
check "$name"
