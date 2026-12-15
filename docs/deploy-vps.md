# Deploy on a VPS (one server, HTTPS, managed from the browser)

After this setup, you do all daily work in the browser. You only touch the
terminal once, to start the stack.

## What you need

- A VPS with Ubuntu 22.04 or newer. 2 CPU and 4 GB RAM is enough to start.
- A domain name, for example `app.mybusiness.com`.
- Access to your domain DNS settings.

Meta and Twilio must reach the app over HTTPS. A domain is required.

## Step 1: Point the domain to the server

In your domain DNS, add an `A` record:

- Name: `app` (or `@` for the main domain)
- Value: the public IP address of your VPS

Wait a few minutes until it resolves. Check with `ping app.mybusiness.com`.

## Step 2: Install Docker on the VPS

Log in to the server, then run:

```bash
curl -fsSL https://get.docker.com | sh
```

## Step 3: Copy the project to the server

Either clone from git, or upload the folder with `scp`:

```bash
scp -r whatsapp-lead-platform user@YOUR_SERVER_IP:/home/user/
```

Then enter the folder:

```bash
cd whatsapp-lead-platform
```

## Step 4: Start everything

```bash
bash scripts/deploy.sh
```

The script:

1. Creates `.env` and fills in random secrets (`JWT_SECRET`, `ENCRYPTION_KEY`, database password).
2. Asks for your domain and sets `BASE_URL` and `FRONTEND_URL` to it.
3. Builds the images and starts the containers.
4. Starts Caddy, which gets a free HTTPS certificate for your domain.

Wait about one minute, then open `https://app.mybusiness.com`.

If the certificate is still missing, run `docker logs leadplatform-caddy` and
look for "certificate obtained". The DNS record is usually the cause.

## Step 5: Finish inside the browser

1. Register the first account. It becomes the admin.
2. Open **Settings > Business** and set the business name, colour, and time zone.
3. Open **Settings > Integrations**:
   - **WhatsApp**: choose "WhatsApp Cloud API (official, by Meta)". Copy the
     webhook URL shown there and paste it in Meta, with the same verify token.
   - **Email**: pick your mail provider and paste the login and app password.
   - **SMS** (optional): add Twilio keys and the sender number.
   - Click **Send test** on each card.
4. Invite your staff from Settings > Users.

## Useful commands

```bash
# Logs
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f backend

# Stop
docker compose -f docker-compose.yml -f docker-compose.prod.yml down

# Restart after a code change
git pull
bash scripts/deploy.sh

# Database backup
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec postgres \
  pg_dump -U leadplatform leadplatform | gzip > backup-$(date +%F).sql.gz
```

## Notes

- Ports 5432 (database), 6379 (Redis), 4000 (API) and 8080 (Evolution) are bound
  to `127.0.0.1` only. The internet reaches the app through Caddy on 443.
- The API updates the database tables on every start. No manual migration step.
- Follow-up jobs run inside the API container. Keep the container running.
- To use the QR code option instead of Meta, start the optional container:
  `docker compose --profile evolution up -d`, then use
  `http://evolution-api:8080` as the Evolution API URL inside the app.
- For the QR code option, the Evolution container needs to be reachable from the
  browser, so publish port 8080 through Caddy or a second domain.
