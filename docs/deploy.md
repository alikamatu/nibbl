# Deploying Nibbl

Nibbl ships as two containers: the **API** (`backend/Dockerfile`, Go on distroless) and the **web app**
(`web/Dockerfile`, Next.js standalone on Node 20). Any platform that runs containers works: a single server
with Docker Compose, Fly.io, Render, Railway, ECS, Cloud Run or Kubernetes. The database is MongoDB as a
replica set (Atlas recommended); files go to S3-compatible storage.

## Environments

`APP_ENV` is `development`, `staging` or `production`.

|                                                                                       | development     | staging                     | production                   |
| ------------------------------------------------------------------------------------- | --------------- | --------------------------- | ---------------------------- |
| Codes and links in API responses (`DEV_RETURN_OTP`)                                   | allowed         | always off                  | always off                   |
| Strong `JWT_SECRET`, https URLs, no wildcard CORS, managed database, `RESEND_API_KEY` | —               | required                    | required                     |
| Paystack                                                                              | mock allowed    | test keys required          | live `sk_live_` key required |
| Storage                                                                               | local           | local (with a volume) or S3 | S3 required                  |
| Logs                                                                                  | readable text   | JSON, one event per line    | JSON, one event per line     |
| `/health`                                                                             | shows providers | plain                       | plain                        |

The API refuses to start when a required setting is missing and lists every problem. Settings that work
but need attention (no Sentry DSN, no Redis, public Photon, local storage) are logged as warnings at start.

## Building the images

```bash
# API (context: backend/)
docker build -t nibbl-api --build-arg RELEASE=$(git rev-parse --short HEAD) backend

# Web (context: repository root, because the app lives in a pnpm workspace)
docker build -f web/Dockerfile -t nibbl-web \
  --build-arg NEXT_PUBLIC_API_URL=https://api.example.com \
  --build-arg NEXT_PUBLIC_SITE_URL=https://example.com \
  --build-arg NEXT_PUBLIC_APP_ENV=production \
  --build-arg NEXT_PUBLIC_RELEASE=$(git rev-parse --short HEAD) \
  --build-arg NEXT_PUBLIC_SENTRY_DSN=... \
  --build-arg NEXT_PUBLIC_MAP_TILE_URL=... --build-arg NEXT_PUBLIC_MAP_ATTRIBUTION=... .
```

`NEXT_PUBLIC_*` values are compiled into the web app, so staging and production each need their own web
image. The API image is the same everywhere: configure it with environment variables.

The API image also contains the seed tool (`/app/seed`). It refuses remote databases unless
`SEED_ALLOW_REMOTE=true`; don't seed production.

## Staging on one server

`docker-compose.staging.yml` runs the API, the web app, Redis, and Caddy for automatic HTTPS.

1. Point two DNS records at the server, for example `staging.example.com` and `api.staging.example.com`.
2. Create `.env.staging` from `.env.example` (it's git-ignored). At least:
   `APP_ENV=staging`, `WEB_DOMAIN`, `API_DOMAIN`, `MONGO_URI` (Atlas), `JWT_SECRET` (48+ random characters),
   `APP_BASE_URL=https://<web domain>`, `API_PUBLIC_URL=https://<api domain>`, `CORS_ORIGIN=https://<web domain>`,
   `RESEND_API_KEY`, `PAYSTACK_MODE=test` with a `sk_test_` key, and `STORAGE_DRIVER=s3` with the S3 settings
   (or leave it `local`: files go to a Docker volume).
3. Start it:
   ```bash
   docker compose -f docker-compose.staging.yml --env-file .env.staging up -d --build
   ```
4. Check `https://<api domain>/ready` returns `{"status":"ready"}`.

## Health checks

- `GET /health`: the process is up. Use for liveness.
- `GET /ready`: the database answers. Use for readiness and load balancers; it returns 503 otherwise.
- Inside the API container, `/app/api healthcheck` calls `/ready` (the image has no shell or curl). The
  Dockerfile's `HEALTHCHECK` uses it.
- On SIGTERM the API stops accepting requests and finishes those in flight for up to 8 seconds.

## Webhooks to register

| Service        | URL                                   | Notes                                                         |
| -------------- | ------------------------------------- | ------------------------------------------------------------- |
| Paystack       | `https://<api>/api/webhooks/paystack` | Signed with the secret key. Handles payments and refunds.     |
| Resend         | `https://<api>/api/webhooks/resend`   | Set `RESEND_WEBHOOK_SECRET` to record bounces and complaints. |
| Arkesel        | `https://<api>/api/webhooks/arkesel`  | Delivery reports; set `ARKESEL_WEBHOOK_SECRET`.               |
| WhatsApp Cloud | `https://<api>/api/webhooks/whatsapp` | Verify token and app secret from `.env`.                      |

## Running more than one API instance

- Set `REDIS_URL` so rate limits and caches are shared.
- Set `ENABLE_CHANGE_STREAMS=true` so live updates reach sockets on every instance.
- Background work is safe to run on every instance: jobs and monthly reports are claimed atomically before
  they run.

## Logs and errors

- Logs are JSON on stdout: one line per request with method, **route pattern** (never the real path, so
  tokens in links aren't logged), status, duration and request ID. Server errors and panics are logged with
  the error.
- Set `SENTRY_DSN` (API) and `NEXT_PUBLIC_SENTRY_DSN` (web, at build time) to report errors to Sentry.
  Reports carry no personal data, and tokens are removed from URLs. `RELEASE` / `NEXT_PUBLIC_RELEASE` tag
  reports with the build. Add `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` at build time to upload
  web source maps.

## Backups

- MongoDB Atlas: turn on continuous backup (point-in-time restore) for production.
- S3: turn on versioning for the bucket holding receipts and photos.

## Before going live: check on staging

- [ ] Sign up, confirm the email, reset a password: emails arrive (Resend).
- [ ] Pay an order with Paystack test card and test mobile money; the webhook confirms it.
- [ ] Refund it in full and in part from Receipts; the refund webhook marks it processed.
- [ ] Online ordering: "Use my current location" works on a phone, address search finds local places,
      the delivery fee and branch are right.
- [ ] Branch pin map loads tiles from your tile provider, with its credit shown.
- [ ] Monthly reports: "Email me" delivers the email with the PDF attached.
- [ ] Trigger an error and see it in Sentry, with tokens removed from URLs.
- [ ] `/ready` turns 503 when the database is unreachable, and back to 200.
