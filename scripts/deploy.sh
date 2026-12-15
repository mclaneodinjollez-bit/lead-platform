#!/usr/bin/env bash
# One-command deploy for a fresh VPS.
# It writes the secrets, sets your domain, builds the images and starts the stack.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is not installed. Install it first: https://docs.docker.com/engine/install/"
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose v2 is missing. Install the docker-compose-plugin."
  exit 1
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
fi

# Fill placeholder secrets only once.
fill() {
  local key="$1" value="$2"
  if grep -qE "^${key}=(change-me.*|32-character-encryption-key-here|leadplatform_secret|)$" .env; then
    sed -i -E "s|^${key}=.*|${key}=${value}|" .env
    echo "Set ${key}"
  fi
}

fill "JWT_SECRET" "$(openssl rand -hex 48)"
fill "ENCRYPTION_KEY" "$(openssl rand -hex 16)"
fill "DB_PASSWORD" "$(openssl rand -hex 16)"
fill "EVOLUTION_API_KEY" "$(openssl rand -hex 16)"

CURRENT_DOMAIN="$(grep -E '^DOMAIN=' .env | cut -d= -f2- || true)"
if [ -z "$CURRENT_DOMAIN" ] || [ "$CURRENT_DOMAIN" = "app.example.com" ]; then
  read -r -p "Your domain (for example app.mybusiness.com): " DOMAIN_IN
  if [ -z "${DOMAIN_IN:-}" ]; then
    echo "A domain is needed: Meta and SMS providers must reach the app over HTTPS."
    exit 1
  fi
  sed -i -E "s|^DOMAIN=.*|DOMAIN=${DOMAIN_IN}|" .env 2>/dev/null || echo "DOMAIN=${DOMAIN_IN}" >> .env
fi

DOMAIN_VAL="$(grep -E '^DOMAIN=' .env | cut -d= -f2-)"
sed -i -E "s|^BASE_URL=.*|BASE_URL=https://${DOMAIN_VAL}|" .env
sed -i -E "s|^FRONTEND_URL=.*|FRONTEND_URL=https://${DOMAIN_VAL}|" .env
sed -i -E "s|^NODE_ENV=.*|NODE_ENV=production|" .env

echo "Building and starting..."
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build

echo
echo "Done. Open https://${DOMAIN_VAL} in your browser."
echo "First visit: register the admin account, then open Settings > Integrations."
echo
echo "Check the logs with: docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f backend"
echo "If the certificate is not ready, wait 1 minute and check: docker logs leadplatform-caddy"
