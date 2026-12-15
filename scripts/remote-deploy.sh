#!/usr/bin/env bash
# Copy the project to your VPS and start it there.
# Needs these values in Settings > Project settings > Secrets:
#   VPS_HOST      server IP address or host name
#   VPS_USER      login user (root, or a user with sudo)
#   VPS_SSH_KEY   the private key (full file contents)
#   DOMAIN        your domain, for example app.mybusiness.com
# Optional:
#   VPS_PORT      SSH port (default 22)
#   VPS_APP_DIR   folder on the server (default /opt/lead-platform)
set -euo pipefail
cd "$(dirname "$0")/.."

: "${VPS_HOST:?Set VPS_HOST in project secrets}"
: "${VPS_USER:?Set VPS_USER in project secrets}"
: "${VPS_SSH_KEY:?Set VPS_SSH_KEY in project secrets}"
: "${DOMAIN:?Set DOMAIN in project secrets}"
VPS_PORT="${VPS_PORT:-22}"
VPS_APP_DIR="${VPS_APP_DIR:-/opt/lead-platform}"

KEY_FILE="$(mktemp /tmp/vps-key.XXXXXX)"
chmod 600 "$KEY_FILE"
trap 'rm -f "$KEY_FILE"' EXIT
printf '%s\n' "$VPS_SSH_KEY" > "$KEY_FILE"

SSH_OPTS=(-i "$KEY_FILE" -p "$VPS_PORT" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20)
TARGET="$VPS_USER@$VPS_HOST"

echo "1/4 Checking the server connection..."
ssh "${SSH_OPTS[@]}" "$TARGET" 'echo "   connected: $(hostname)"'

echo "2/4 Copying the project to $VPS_APP_DIR ..."
ssh "${SSH_OPTS[@]}" "$TARGET" "mkdir -p '$VPS_APP_DIR'"
rsync -az --delete \
  --exclude node_modules --exclude .git --exclude dist --exclude uploads \
  --exclude .env --exclude '*.log' \
  -e "ssh ${SSH_OPTS[*]}" \
  ./ "$TARGET:$VPS_APP_DIR/"

echo "3/4 Starting Docker and the stack..."
ssh "${SSH_OPTS[@]}" "$TARGET" "bash -s" <<REMOTE
set -e
cd '$VPS_APP_DIR'
SUDO=""
if [ "\$(id -u)" != "0" ]; then SUDO="sudo"; fi
if ! command -v docker >/dev/null 2>&1; then
  echo "   installing Docker..."
  curl -fsSL https://get.docker.com | \$SUDO sh
fi
\$SUDO systemctl enable --now docker >/dev/null 2>&1 || true
chmod +x scripts/deploy.sh
echo '$DOMAIN' | bash scripts/deploy.sh
REMOTE

echo "4/4 Checking the live site..."
for i in $(seq 1 30); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "https://$DOMAIN/health" || true)
  if [ "$CODE" = "200" ]; then
    echo "Ready: https://$DOMAIN"
    exit 0
  fi
  sleep 10
done

echo "The stack is up, but https://$DOMAIN/health did not answer 200 yet."
echo "Most common cause: the domain does not point to the server yet."
echo "Check on the server: docker logs leadplatform-caddy"
exit 1
