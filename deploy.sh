#!/bin/bash
# Deploy this app to the server: build the frontend, upload the committed files, restart if the
# backend changed, check the app answers, and go back to the previous version if it does not.
#
#   ./deploy.sh            deploy (everything must be committed and pushed to GitHub)
#   ./deploy.sh --force    deploy even with changes not in GitHub (not recommended)
#
# Server address and key come from deploy.env (not in git); see deploy.env.example.
set -euo pipefail
cd "$(dirname "$0")"

# ---------- this app ----------
APP="SNMP Monitor"
REMOTE_DIR="snmp-monitor"         # folder in the server user's home
SERVICE="snmp-monitor"             # systemd service
CHECK_PATH="/api/providers"       # answers 200 when the backend runs
CHECK_OK="200"
PORT=8080
# Files that live only on the server and must never be overwritten or removed
KEEP=(config.env 'backend/traffic*.db*' 'backend/rrd*/' backend/.venv frontend/node_modules engineer-questions.txt)
SKIP_UPLOAD=()
# ------------------------------

source ./deploy.env 2>/dev/null || { echo "deploy.env not found. Run: cp deploy.env.example deploy.env (then set SERVER and KEY)"; exit 1; }
: "${SERVER:?set SERVER in deploy.env}" "${KEY:?set KEY in deploy.env}"
KEY="${KEY/#\~/$HOME}"
SSH=(ssh -i "$KEY" -o BatchMode=yes -o ConnectTimeout=15 "$SERVER")
RSYNC_SSH="ssh -i $KEY -o BatchMode=yes -o ConnectTimeout=15"
HOST="${SERVER#*@}"
URL="http://$HOST$([ "$PORT" = 80 ] || echo ":$PORT")"
say() { printf '\n== %s\n' "$*"; }
fail() { printf '\nFAILED: %s\n' "$*"; exit 1; }

# 1. Everything must be in GitHub, so the server always runs code that is saved there
if [ "${1:-}" != "--force" ]; then
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    git status --short --untracked-files=no
    fail "you have changes not committed. Commit and push first, then deploy."
  fi
  UP=$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null) || fail "this branch has no GitHub branch to compare with."
  if [ "$(git rev-parse HEAD)" != "$(git rev-parse "$UP")" ]; then
    fail "your commits are not pushed to GitHub ($UP). Run: git push, then deploy."
  fi
else
  echo "WARNING: --force: deploying without checking that everything is in GitHub."
fi
VERSION="$(git log -1 --format='%h %s')"

say "Building the frontend"
(cd frontend && npm run build --silent) || fail "the frontend build failed (see above). Nothing was uploaded."

say "Checking the server"
"${SSH[@]}" true || fail "cannot connect to $SERVER."

EXCL=$(printf -- "--exclude=%q " "${KEEP[@]}")    # quoted for the server's shell
say "Saving the current server version (for going back)"
"${SSH[@]}" "mkdir -p $REMOTE_DIR && rsync -a --delete $EXCL $REMOTE_DIR/ $REMOTE_DIR.prev/" \
  || fail "could not save the current version. Nothing was uploaded."

say "Uploading"
LIST=$(mktemp); trap 'rm -f "$LIST"' EXIT
git ls-files | grep -vxF -f <(printf '%s\n' "${SKIP_UPLOAD[@]}") > "$LIST"
CHANGED=$(rsync -a --files-from="$LIST" --out-format='%n' -e "$RSYNC_SSH" ./ "$SERVER:$REMOTE_DIR/")
rsync -a --delete -e "$RSYNC_SSH" frontend/dist/ "$SERVER:$REMOTE_DIR/frontend/dist/"
if [ -n "$CHANGED" ]; then echo "$CHANGED" | sed 's/^/  /'; else echo "  (no source files changed)"; fi

rollback() {
  echo; echo "Going back to the previous version..."
  "${SSH[@]}" "rsync -a --delete $EXCL $REMOTE_DIR.prev/ $REMOTE_DIR/ && sudo systemctl restart $SERVICE" \
    && echo "The previous version is running again." || echo "Going back failed too: log in to the server and check."
}

if grep -qx 'backend/requirements.txt' <<<"$CHANGED"; then
  say "Installing backend packages (requirements.txt changed)"
  "${SSH[@]}" "cd $REMOTE_DIR/backend && .venv/bin/pip install -q -r requirements.txt" || { rollback; fail "installing packages failed."; }
fi

if grep -qE '^backend/.*[^/]$|^[^/]+\.json$' <<<"$CHANGED"; then
  say "Restarting $SERVICE (the backend changed)"
  "${SSH[@]}" "sudo systemctl restart $SERVICE" || { rollback; fail "the restart failed."; }
else
  say "No backend change: no restart needed"
fi

say "Checking the app"
code=""
for _ in $(seq 1 30); do
  code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$URL$CHECK_PATH" || true)
  [[ " $CHECK_OK " == *" $code "* ]] && break
  sleep 1
done
page=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$URL/" || true)
if [[ " $CHECK_OK " != *" $code "* || "$page" != 200 ]]; then
  "${SSH[@]}" "sudo journalctl -u $SERVICE -n 15 --no-pager" || true
  rollback
  fail "the app did not answer (page $page, backend $code)."
fi

printf '\nOK: %s is running at %s\n    version: %s\n' "$APP" "$URL" "$VERSION"
