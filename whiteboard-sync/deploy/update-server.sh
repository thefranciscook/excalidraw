#!/bin/bash
# Update the whiteboard server to the latest master, run by the GitHub deploy
# workflow (.github/workflows/deploy.yml).
#
# Installed on the VPS as /usr/local/sbin/whiteboard-update (owned by root,
# mode 755, with the settings below set to the real ones), and run only through
# a dedicated SSH key whose authorized_keys line forces it:
#
#   command="sudo /usr/local/sbin/whiteboard-update",restrict ssh-ed25519 AAAA… whiteboard-server-deploy
#
# with a sudoers rule allowing exactly that (visudo -f /etc/sudoers.d/whiteboard-update):
#
#   <deploy user> ALL=(root) NOPASSWD: /usr/local/sbin/whiteboard-update
#
# Whatever command the SSH client asks for is ignored, so the key can do
# nothing but this. Install a copy (not a link into the checkout), so a commit
# can't change what runs as root.
#
# What it prints ends up in the workflow's log, which anyone can read: never
# print the service's log, board ids or settings here.
set -euo pipefail
cd /

CHECKOUT=/opt/whiteboard              # a clone of the repo, used for nothing else
LIVE=/home/ubuntu/whiteboard-sync     # where server.js runs, with data/ and node_modules/
WEB=/var/www/excalidraw               # the web root
SERVICE=whiteboard-sync
PORT=3010
BRANCH=master

# Everything but the restart runs as the owner of the files, not as root.
owner=$(stat -c %U "$LIVE")
home=$(getent passwd "$owner" | cut -d: -f6)
as_owner() { runuser -u "$owner" -- env HOME="$home" PATH="$home/.local/bin:$PATH" "$@"; }
git_() { as_owner git -C "$CHECKOUT" "$@"; }

git_ fetch --quiet origin "$BRANCH"
git_ reset --quiet --hard "origin/$BRANCH"
after=$(git_ rev-parse HEAD)

# The last commit that was deployed. It's gone while a run is busy, so after a
# failed one (or before the first) everything counts as changed: the next run
# installs and restarts again, also when it goes back to the commit before.
marker=$CHECKOUT/.git/deployed
before=$(as_owner cat "$marker" 2>/dev/null || true)
changed() { [ -z "$before" ] || ! git_ diff --quiet "$before" "$after" -- "$@"; }

as_owner rm -f "$marker"

# Only adds and replaces files: data/, .env and the like aren't in the repo, so
# they stay as they are.
as_owner rsync -rlpt "$CHECKOUT/whiteboard-sync/" "$LIVE/"

if changed whiteboard-sync/package.json; then
  as_owner env -C "$LIVE" npm install --omit=dev --no-audit --no-fund --loglevel=error
  as_owner env -C "$LIVE" npx playwright install chromium >/dev/null
  echo "installed packages"
fi

# Anything but the files that the server doesn't load.
if changed whiteboard-sync \
  ':(exclude)whiteboard-sync/README.md' \
  ':(exclude)whiteboard-sync/.gitignore' \
  ':(exclude)whiteboard-sync/deploy' \
  ':(exclude)whiteboard-sync/test' \
  ':(exclude)whiteboard-sync/render' \
  ':(exclude)whiteboard-sync/*.sh' \
  ':(exclude)whiteboard-sync/*.mts' \
  ':(exclude)whiteboard-sync/*.html' \
  ':(exclude)whiteboard-sync/server-sync.js' \
  ':(exclude)whiteboard-sync/sw.js'; then
  systemctl restart "$SERVICE"
  echo "restarted $SERVICE"
else
  echo "no server change; $SERVICE left running"
fi

# Healthy = it answers on localhost: a share link that doesn't exist.
healthy=
for _ in $(seq 15); do
  if curl -s -m 5 "http://127.0.0.1:$PORT/api/shared/deploy-check" | grep -q '"status":"unknown"'; then
    healthy=1
    break
  fi
  sleep 1
done
if [ -z "$healthy" ]; then
  echo "$SERVICE is not answering on $PORT. On the VPS: journalctl -u $SERVICE -n 50"
  exit 1
fi

# Uploads keep the scripts of earlier builds, for boards that are still open in
# one. Drop those that were last part of a build two weeks before the live one.
if [ -f "$WEB/index.html" ]; then
  limit=$(date -d "@$(($(stat -c %Y "$WEB/index.html") - 14 * 86400))" '+%F %T')
  for dir in "$WEB/assets" "$WEB/render/assets"; do
    if [ -d "$dir" ]; then
      runuser -u "$(stat -c %U "$dir")" -- find "$dir" -type f ! -newermt "$limit" -delete
    fi
  done
fi

echo "$after" | as_owner tee "$marker" >/dev/null
echo "healthy on $PORT"
echo "deployed $after"
