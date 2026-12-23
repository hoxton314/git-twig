#!/bin/bash
# flatpak-smoke.sh <bundle>: install the bundle and check that Twig starts in
# the sandbox. Runs in the build container (needs flatpak, Xvfb and D-Bus).
set -euo pipefail

ID=dev.hoxton.Twig

if [ "${1:-}" != --session ]; then
  flatpak install --user --noninteractive --bundle "$1"
  flatpak info --user "$ID"
  XDG_RUNTIME_DIR=$(mktemp -d)
  export XDG_RUNTIME_DIR
  exec dbus-run-session -- xvfb-run -a bash "$0" --session
fi

owned() {
  local reply
  reply=$(gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
    --method org.freedesktop.DBus.NameHasOwner "$ID.SingleInstance")
  [[ $reply == *true* ]]
}

flatpak run "$ID" > twig.log 2>&1 &
trap 'flatpak kill "$ID" || true; cat twig.log' EXIT

for _ in $(seq 60); do owned && break; sleep 1; done
owned || { echo "::error::Twig didn't start in the sandbox"; exit 1; }
echo "started as $ID"

# A second launch hands over to the running one and exits.
timeout 60 flatpak run "$ID"
echo "single instance works"

# git in the sandbox: the user's own configuration, a commit, and a clone (which
# starts git's other programs).
git_test=$HOME/twig-smoke
# Made out here: in CI the home directory belongs to another user than root, and
# the sandbox's root has no special rights.
mkdir -p "$HOME/.config/git" "$git_test"
git config --file "$HOME/.config/git/config" user.name "Smoke Test"
git config --file "$HOME/.config/git/config" user.email smoke@example.com
sandbox_git() { timeout 60 flatpak run --command=git "$ID" "$@"; }
sandbox_git --version
sandbox_git init -q "$git_test/a"
sandbox_git -C "$git_test/a" commit -q --allow-empty -m "from the sandbox"
sandbox_git clone -q "file://$git_test/a" "$git_test/b"
[ "$(sandbox_git -C "$git_test/b" log -1 --format='%an: %s')" = "Smoke Test: from the sandbox" ] \
  || { echo "::error::git doesn't work in the sandbox"; exit 1; }
echo "git works"

sleep 5
owned || { echo "::error::Twig stopped by itself"; exit 1; }
test -d "$HOME/.var/app/$ID/data/$ID" || { echo "::error::no data directory"; find "$HOME/.var/app/$ID"; exit 1; }
