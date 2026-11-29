# TradeClip — Licence + Customer Server on Cloudflare (v1)

Cloudflare Workers + D1 version of `../server/` (Node + SQLite).
**Same API, same DB schema, same packages, same rules** — only the
runtime changed. This is the version Hiếu chose to run:
*"chỉ chạy quản lý key và khách hàng"* — on Cloudflare.

> **Status: implemented, NOT deployed live.**
> No Cloudflare account has been used, no D1 database created remotely,
> no Worker deployed. See "Deploy" below for the steps Hiếu still needs
> to do (Cloudflare account + `wrangler login`).

## Scope — ONLY key + customer management

- Customers: name, phone, Zalo, Facebook, email, notes.
- Keys: `AVT-XXXX-XXXX-XXXX`, package **Trial 7 ngày / Pro 1 tháng /
  Pro 1 năm / Team 3 máy**, created/expiry, status
  (`unactivated` / `active` / `expired` / `locked` / `revoked`),
  videos used/limit, machines (Hardware ID).
- **1 key = 1 machine only** (Team = 3 machines). A customer who wants
  both Windows and MacBook needs 2 separate keys (or a Team key).
  Confirmed by Hiếu 2026-11-28.
- Activations, renewals/payments, usage events — full history per key.
- Rules: wrong/expired/locked/revoked key = no entry; online check
  every **7 days**; app works offline up to **30 days** after the last
  successful check, then locks until re-checked; transfers **1–2/year**,
  old machine deactivated first.

**NOT in this Worker — by design:**
- No TTS, no video rendering, no chart, no news fetching.
- No BYOK API handling. Customers' API keys (Gemini / ChatGPT / Claude /
  ElevenLabs…) stay encrypted on the customer's own machine. Any request
  body containing an API-key field is rejected with `400 forbidden_field`.

## Privacy — what the server NEVER stores

- Customer videos, uploaded photos/videos, or any video content.
- Customers' BYOK API keys. See above.

## Stack

- Cloudflare **Workers** (the API, `src/worker.js`)
- Cloudflare **D1** (SQLite database, `migrations/0001_init.sql`)
- **Wrangler** CLI for local dev + deploy (`wrangler.toml`)
- Zero npm runtime dependencies. `wrangler` is a dev-only tool.

## Setup (first time)

### 1. Install Wrangler

```bash
cd server-cloudflare
npm install        # installs wrangler locally (dev only)
# or: npx wrangler --version
```

Requires Node.js ≥ 18. No Cloudflare account is needed for local dev.

### 2. Create the D1 database (remote — needs a Cloudflare account)

```bash
npx wrangler login
npx wrangler d1 create tradeclip-licence
# -> copy the database_id it prints into wrangler.toml
#    (replace REPLACE_WITH_D1_DATABASE_ID)
```

### 3. Apply migrations

```bash
npm run db:migrate:local    # local D1 (for wrangler dev --local)
npm run db:migrate:remote   # remote D1 (after step 2)
```

### 4. Set secrets (remote)

```bash
# Hash a password first:
printf '%s' 'mat-khau-cua-ban' | sha256sum
# -> put the hex in the secret below (wrangler will prompt for the value)
npx wrangler secret put ADMIN_PASSWORD_HASH
npx wrangler secret put ADMIN_TOKEN_SECRET
```

For **local dev**, copy `.dev.vars.example` to `.dev.vars` and fill in
the same values (`.dev.vars` is gitignored, never commit it):

```bash
cp .dev.vars.example .dev.vars
```

Without `ADMIN_PASSWORD_HASH`, admin login is disabled
(`503 admin_not_configured`) — the public app endpoints still work.

### 5. Demo seed (local / test only — never on production)

```bash
npm run db:seed:local
```

Seeds 2 clearly-marked DEMO rows (`scripts/seed-demo.sql`, keys
`AVT-DEMO-0001-PRO1` / `AVT-DEMO-0002-TRIAL`). The Worker never
auto-seeds; this file is **not** a migration. Delete before real use.

## Run locally

```bash
npm run dev            # wrangler dev --local, http://127.0.0.1:8787
curl http://127.0.0.1:8787/health
```

`npm run dev` applies local migrations first (the `predev` script) —
a fresh local D1 has no tables until `migrations apply` runs, and
`wrangler dev --local` does not reliably apply them on its own.

Test (spawns `wrangler dev --local` on a temp port, runs the full
activate/check/usage/admin flow, then kills it):

```bash
npm test
```

## Deploy

```bash
npm run db:migrate:remote
npm run deploy
# -> https://tradeclip-licence.<your-subdomain>.workers.dev
```

Optional: add a custom domain in the Cloudflare dashboard, e.g.
`https://licence.<your-domain>` — point the desktop app + admin panel
at that URL. Always use HTTPS in production (Workers gives you HTTPS
by default on `*.workers.dev` and on custom domains).

Backup: D1 has point-in-time restore in the dashboard. For v1, also
export a snapshot regularly:

```bash
npx wrangler d1 export tradeclip-licence --remote --output=backup.sql
```

## Cost / limits (Cloudflare free tier, as of 2026-11-28)

| Service | Free tier | This app's use |
|---|---|---|
| Workers requests | 100,000 / day | App checks a key every 7 days + 1 usage call per video. Even 1,000 customers checking daily = ~1–2k requests/day. Well within free. |
| Workers CPU | 10 ms / request | Small JSON + a few D1 queries per request — a few ms. Well within free. |
| D1 storage | 5 GB | Licence/customer rows are tiny (KB per customer). 5 GB = hundreds of thousands of customers. |
| D1 rows read | 5,000,000 / day | A handful of rows per request. Well within free. |
| D1 rows written | 100,000 / day | One row per activation / usage event. Well within free. |

If usage grows past free limits, the paid Workers plan is $5/month
and D1 charges per million rows read/written — still far cheaper than
a VPS for this workload. No server to keep running, no OS to patch.

## API

Base: `http://127.0.0.1:8787` locally, or
`https://tradeclip-licence.<subdomain>.workers.dev` after deploy.
Identical to `../server/README.md`.

### App endpoints (no auth, rate-limited 60/min/IP per isolate)

| Method | Path | Body | Success |
|---|---|---|---|
| POST | `/api/v1/activate` | `{key, hardware_id, machine_label?}` | 200 `{package, expires_at, videos_left, machines_quota, …}` — first activation flips `unactivated` → `active`; a 2nd machine on a 1-machine key returns `403 machine_limit` |
| POST | `/api/v1/check` | `{key, hardware_id}` | 200 same payload; updates `last_check_at`. Unregistered machine → `403 machine_not_registered` |
| POST | `/api/v1/usage` | `{key, hardware_id, videos}` | 200 after incrementing `videos_used`; over limit → `403 video_limit` |
| POST | `/api/v1/deactivate` | `{key, hardware_id}` | 200 — frees the machine slot, counts 1 transfer |

Errors: `invalid_key` 404, `expired` / `locked` / `revoked` / `machine_limit` /
`transfer_limit` / `video_limit` 403, each with a Vietnamese `message`
the app can show directly.

### Admin endpoints (Bearer token, Hiếu only)

Login first:

```bash
curl -X POST localhost:8787/api/v1/admin/login \
  -H 'content-type: application/json' \
  -d '{"username":"hieu","password":"<mat-khau>"}'
# -> {"token":"..."}  (valid 12h)
```

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/admin/stats` | totals, active/expiring/locked keys, estimated revenue |
| GET/POST | `/api/v1/admin/customers` (+ `?q=`) | list/search, create |
| GET | `/api/v1/admin/customers/:id` | detail + that customer's keys |
| GET/POST | `/api/v1/admin/keys` (`?q=&package=&status=`) | list/search (keys **masked**), create — full key returned **once** at creation, copy it to the customer then |
| GET | `/api/v1/admin/keys/:id` | detail: machines, activation history, renewals |
| POST | `/api/v1/admin/keys/:id/lock` | lock (app then refuses the key) |
| POST | `/api/v1/admin/keys/:id/unlock` | unlock (expired keys must be renewed instead) |
| POST | `/api/v1/admin/keys/:id/renew` | `{months, videos, amount_vnd, note}` — extends expiry from the later of now/expiry, adds videos, re-activates |
| POST | `/api/v1/admin/keys/:id/revoke` | permanent, old key never works again |
| POST | `/api/v1/admin/keys/:id/change-key` | new key string, old one invalidated immediately; full new key returned once |
| POST | `/api/v1/admin/keys/:id/machines/:machineId/revoke` | deactivate one machine |

## How the desktop app + admin panel connect

```
Desktop app (Tauri, Windows/macOS)                Admin panel (Hiếu only)
  LICENCE_SERVER_URL=https://licence.…               LICENCE_SERVER_URL=https://licence.…
  POST /activate {key, hardware_id}  ──┐   ┌──  POST /admin/login (ADMIN_PASSWORD_HASH)
  POST /check    {key, hardware_id}    ├──►│ Licence Worker (this folder)
  POST /usage    {key, hardware_id}  ──┘   │ D1: customers / keys / machines /
  POST /deactivate                         │ activations / renewals / usage_events
                                            └──  Admin CRUD above (Bearer token)
```

- Desktop app: set the server URL in the Tauri app env/config
  (`LICENCE_SERVER_URL`). App caches the last successful check
  (package, expiry, videos left) so it works offline up to 30 days.
- Admin panel: the trial admin artifact
  (`quan-ly-key-khach-hang-app-video-trader`) is **demo data only
  and not connected**. To connect it, point its API calls at this
  Worker's `/api/v1/admin/*` endpoints with the Bearer token from
  `/admin/login`, and remove its demo dataset.

## Differences vs the Node server (`../server/`)

| | Node server | This Cloudflare version |
|---|---|---|
| Runtime | Node.js ≥ 22, `node:http` | Workers fetch handler |
| Database | SQLite file (`data/licence.db`) | D1 (SQLite, managed) |
| DB access | sync `node:sqlite` | async `env.DB.prepare().bind()` |
| Crypto | `node:crypto` | Web Crypto (`crypto.subtle`) |
| Auth | env vars, HMAC tokens | same, via `wrangler secret` / `.dev.vars` |
| Rate limit | in-memory Map (one process) | in-memory Map **per isolate** (best-effort; add Cloudflare edge rate limiting in the dashboard for strict enforcement) |
| Demo seed | auto-seed on empty DB (unless `SEED_DEMO=false`) | **never auto-seeds** — seed only via `scripts/seed-demo.sql` (a Worker can run on many isolates; auto-seeding would race) |
| Deploy | VPS + reverse proxy + HTTPS | `wrangler deploy`, HTTPS by default |
| API / schema / rules | — | identical |

## Files

```
server-cloudflare/
  wrangler.toml         Worker name, D1 binding, vars
  package.json          scripts: dev / deploy / test / db:*
  .dev.vars.example     local secrets template (copy to .dev.vars)
  src/worker.js         fetch handler, all endpoints, rate limiting
  src/db.js             D1 helpers, packages, key gen, seed rules
  src/auth.js           admin login (Web Crypto SHA-256/HMAC tokens)
  migrations/0001_init.sql   D1 schema (same as Node version)
  scripts/seed-demo.sql     DEMO seed only — NOT a migration
  test/test-worker.mjs  end-to-end test (local wrangler dev + local D1)
```

## Verified (2026-11-28, local — wrangler 4.169.0, Node 24)

- `node --check` on `src/worker.js`, `src/db.js`, `src/auth.js`,
  `test/test-worker.mjs` — all pass.
- `npm test` — **25/25 checks pass** (local `wrangler dev --local` +
  local D1, ~17s): health, admin login good/bad, stats without token
  rejected, create customer + Pro 1m key, wrong key 404, activate on
  machine 1, 2nd machine 403 `machine_limit`, check, usage counting
  (2 videos → 98 left), BYOK field rejected, lock → activate blocked,
  unlock, deactivate/transfer, activate on new machine, renew
  (+1 month, +50 videos → limit 150), key detail
  (machines/history/renewals), stats, masked key list, expired key →
  activate blocked, revoke → activate blocked. Same flow as the Node
  server's 26 checks, minus that test's weak "key masked" tautology.
- Demo seed verified: `scripts/seed-demo.sql` via
  `wrangler d1 execute --local` inserts both DEMO rows
  (`AVT-DEMO-0001-PRO1` Pro 1m unactivated,
  `AVT-DEMO-0002-TRIAL` Trial expired).
- Two test-harness gotchas found and fixed in the repo: (1) a fresh
  local D1 has no tables until `migrations apply` runs — the test and
  `npm run dev` (via `predev`) now apply migrations explicitly;
  (2) a stale `wrangler dev` can survive on the test port — the test
  frees the port and wipes `.wrangler/` first.
- NOT deployed live: no Cloudflare account used, no remote D1 created,
  no Worker URL exists yet.

## Still needs Hiếu's Cloudflare account + domain

- A Cloudflare account (free tier is enough for v1) + `wrangler login`.
- `wrangler d1 create tradeclip-licence` → fill `database_id` in
  `wrangler.toml` → `npm run db:migrate:remote`.
- `wrangler secret put ADMIN_PASSWORD_HASH` (+ `ADMIN_TOKEN_SECRET`).
- `npm run deploy` → Worker URL; optional custom domain
  (`licence.<your-domain>`).
- Connecting the trial admin artifact + Tauri app to the Worker URL.
- Admin password rotation procedure (change the secret, re-deploy).
