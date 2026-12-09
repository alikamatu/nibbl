# Nibbl

The menu that brings them back. Guests scan a table QR code, order, pay or call a waiter. Restaurants get the order board, receipts, coupons and a customer relationship in one product.

Guest line: **Scan. Order. Nibbl.**

Visual design follows the Clean Scan brand kit (v1.0): Midnight `#0B1F33`, Scan Blue `#2E5BFF`, Paper `#F6F8FB`, Mist `#DCE4EE`, Signal Lime `#C8F34D`, Slate `#5B6B7F`. Plus Jakarta Sans for headings, Inter for body, JetBrains Mono for codes and receipts. Signal Lime is a fill, never text on a light background.

## Architecture

```
web/        Next.js guest site, marketing home and restaurant dashboard (@nibbl/web)
backend/    Go API (Chi), MongoDB, Paystack, PDF receipts, QR cards
packages/   Shared workspace configs (@nibbl/eslint-config, @nibbl/typescript-config)
```

One API process serves REST and WebSockets. The guest site and the dashboard are the same Next.js app.

Realtime defaults to an **in-process event hub**: the handler that writes an order, cart or waiter call publishes to the sockets in that process. That is the right default for a single API binary and it is what local development runs. Set `ENABLE_CHANGE_STREAMS=true` when you run more than one API instance. A MongoDB change stream on `orders`, `carts` and `waiter_calls` then fans the same events out, and the writer skips its own publish so each socket sees the event once. Change streams need the replica set.

### Why a MongoDB job runner

Win-back (day 1, day 7, day 21) is stored in the `jobs` collection and inserted in the **same multi-document transaction** as payment, guest totals and the receipt. A worker in the API process claims due jobs with `findOneAndUpdate`. There is no Redis to run locally, and a job cannot be committed without the payment that caused it. Delivery is at-least-once; a message is logged after the job runs.

### Payments

Paystack is used for cards and mobile money. Webhooks are verified with HMAC-SHA512 (`X-Paystack-Signature`) over the raw body and applied once: a second delivery does not create a second receipt or add the visit again. `PAYSTACK_MODE=mock` (the default when no secret key is set) never calls Paystack. The guest confirms on a sample page, which runs the same confirmation path.

Pay later records the order for the kitchen and creates the receipt only when a waiter, manager or owner marks it paid at the counter.

Payment confirmation, coupon redemption, guest totals and receipt creation run in one MongoDB transaction. The PDF is written just after that transaction commits, and can be regenerated from the receipt document.

### Plans

| Plan    | Includes                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------- |
| Starter | Menu, orders, tables and QR cards, waiter calls, coupons, receipts, basic customer list           |
| Growth  | Tags and manual SMS / WhatsApp / email campaigns, taste memory ("the usual"), feedback inbox      |
| Pro     | Quiet-hour coupons, streak rewards, automated win-back, analytics, multi-branch, sales statements |

Olive & Oak is seeded on Pro. Harbour Counter is seeded on Starter so the gate can be seen. Subscription billing and buying message credits are **not** connected to a payment processor. Credits are a balance on the restaurant and the log provider records each send.

### Messaging and storage

`messaging.Provider` is the seam for SMS, WhatsApp and email. The included provider is `log`: it records the message in `messages` and does not call a network. Swap the provider without changing campaigns or win-back copy.

`storage.Store` saves receipt PDFs, table cards and uploaded photos. `local` writes to `STORAGE_PATH` and serves them at `/api/files/`. `s3` uses any S3-compatible endpoint.

### Staff roles

Owner (settings, staff, branches), manager (menu, coupons, customers, campaigns, analytics), waiter (orders served, calls, counter payment), kitchen (new → preparing → ready only). Every staff query is scoped to that restaurant. A miss across tenants is a 404.

## Collections

`restaurants`, `branches`, `staff`, `tables`, `categories`, `items`, `carts`, `orders`, `payments`, `receipts`, `coupons`, `coupon_codes`, `guest_profiles`, `otp_codes`, `waiter_calls`, `feedback`, `campaigns`, `messages`, `jobs`, `counters`, `webhook_events`.

Money is stored as integer minor units and is never rewritten when the currency changes. Each restaurant has an ISO 4217 `currency` (Olive & Oak is seeded as `GHS`). Every amount on screen, in API text, and on PDF receipts goes through one formatter: `GH₵ 19.50`. The owner edits the code in Settings. Paystack live mode still sends `PAYSTACK_CURRENCY` to Paystack.

Totals: discount comes off the subtotal, then service charge and tax are each a percentage of what remains. They do not compound. Half-up rounding. The seeded receipt `NBL-000482` is 19.50 − 2.00, service 10% = 1.75, tax 7% = 1.23, total 20.48.

Return rate is guests with at least two paid orders in the window, divided by guests with at least one. Orders with no number attached are not in the rate. Coupon redemption is codes created in the window that are redeemed, divided by codes created in the window.

## Setup

Prerequisites: Go 1.26+, Node 20+, pnpm 9+, and MongoDB as a single-node replica set (transactions and optional change streams).

```bash
make setup        # installs pnpm workspace deps, Go modules, Husky hooks, and .env
make db-up        # starts MongoDB single-node replica set via Docker Compose
make seed         # seeds demo restaurants and fixtures
make dev          # runs both Go API and Next.js web app (or `make dev-api` / `make dev-web`)
```

### Monorepo Commands & Standards

The repository uses **pnpm workspaces**, **Turborepo**, **Makefile** orchestration, **ESLint**, **Prettier**, **golangci-lint**, **Husky**, **lint-staged**, and **Commitlint** (Conventional Commits: `feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, etc.).

```bash
pnpm check        # format check, ESLint, TypeScript typecheck, gofmt check, go vet
pnpm format       # auto-format web/config files (or `make format` for web + Go)
pnpm lint         # lint JS/TS workspaces via Turborepo (or `make lint` for web + Go)
pnpm typecheck    # TypeScript check across workspaces
pnpm build        # build web workspace (or `make build` for web + Go)
```

Git hooks run automatically on commit:

- `pre-commit`: runs `lint-staged` (ESLint + Prettier on staged web/config files, `gofmt` + `go vet` on staged Go files)
- `commit-msg`: validates Conventional Commit messages via Commitlint

- Marketing home: http://localhost:3000
- Olive & Oak table 12: http://localhost:3000/t/olive-table-12
- Guest Ama: `+15550100012` (Welcome back, Ama. The usual?)
- Receipt: http://localhost:3000/r/NBL-000482
- Staff: `owner@oliveandoak.test`, `manager@oliveandoak.test`, `waiter@oliveandoak.test`, `kitchen@oliveandoak.test` — password `nibbl-demo`
- Harbour (Starter): `owner@harbour.test` / `nibbl-demo`

`DEV_RETURN_OTP=true` puts the one-time code in the API response so signup works without an SMS provider. Turn it off anywhere the API is shared.

### Tests

```bash
cd backend && go test ./...
cd ../web && npm run build
```

Tests cover order placement and sold-out items, pay-later then counter payment, Paystack webhook signature and idempotency, coupon rules (minimum spend, quiet hours, one use), receipt totals and PDF, split bill, tenant isolation, staff roles, analytics return rate and peak hours checked against an independent recount of the seed, and quiet-hour detection.

## Environment

See `.env.example`. Do not commit `.env`.

| Variable                                                                                    | Purpose                                                              |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `MONGO_URI`                                                                                 | Replica set URI. Default `mongodb://127.0.0.1:27017/?replicaSet=rs0` |
| `MONGO_DB`                                                                                  | Database name                                                        |
| `API_ADDR`                                                                                  | API listen address                                                   |
| `API_PUBLIC_URL` / `APP_BASE_URL`                                                           | Absolute links for files, QR codes and coupons                       |
| `JWT_SECRET`                                                                                | Staff and guest tokens                                               |
| `PAYSTACK_MODE`                                                                             | `mock` or `live`                                                     |
| `PAYSTACK_SECRET_KEY`                                                                       | Live secret; also the webhook HMAC key                               |
| `PAYSTACK_PUBLIC_KEY`                                                                       | Publishable key for a live checkout                                  |
| `PAYSTACK_CURRENCY`                                                                         | Required by Paystack in live mode. Not shown in the UI               |
| `STORAGE_DRIVER`                                                                            | `local` or `s3`                                                      |
| `STORAGE_PATH`                                                                              | Disk directory for `local`                                           |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_PUBLIC_BASE` | S3-compatible storage                                                |
| `MESSAGING_DRIVER`                                                                          | `log`                                                                |
| `DEV_RETURN_OTP`                                                                            | Include the OTP in the response when true                            |
| `ENABLE_CHANGE_STREAMS`                                                                     | Fan-out via MongoDB change streams                                   |
| `WINBACK_DAY1`, `WINBACK_DAY7`, `WINBACK_DAY21`                                             | Go durations. Defaults 24h, 168h, 504h                               |
| `CORS_ORIGIN`                                                                               | Browser origin allowed to call the API                               |
| `NEXT_PUBLIC_API_URL`                                                                       | API origin used by the Next.js app                                   |

Seed refuses a `mongodb.net` URI unless `SEED_ALLOW_REMOTE=true`.

## What is stubbed

- Paystack live charges, when keys are set, are implemented (initialize + signed webhook). Without keys the app stays in mock mode.
- SMS, WhatsApp and email delivery stop at the log provider.
- S3 storage is implemented and unused until `STORAGE_DRIVER=s3`.
- Subscription billing and purchasing message credits are not connected to a processor. Plan and credit balance are stored on the restaurant and enforced.
- Menu photos in the seed are sample photographs for the demo. Restaurants replace them in the menu manager.
