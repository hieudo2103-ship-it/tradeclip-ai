# TradeClip — Licence + Customer Server (v1)

Small server that links the **desktop app** and **Hiếu's admin panel**.
It is the single source of truth for licence keys and customer data.

> **Status: implemented + tested locally. NOT deployed live.**
> No public server, no domain, no HTTPS yet — see "Deploy on a VPS" below.
> Data here is only 2 clearly-marked DEMO seed rows. No real customer data.

## What it does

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

## Privacy — what the server NEVER stores

- Customer videos, uploaded photos/videos, or any video content.
- Customers' BYOK API keys (Gemini / ChatGPT / Claude / ElevenLabs…).
  Those stay encrypted on the customer's own machine. Any request
  containing an API-key field is rejected with `400 forbidden_field`.

## Stack

Node.js ≥ 22, **zero external dependencies** (built-in `node:http` +
`node:sqlite`). SQLite file DB, no paid service, no Docker required.

## Run locally

```bash
cd server
cp .env.example .env
# Set a real admin password hash:
#   printf '%s' 'mat-khau-cua-ban' | sha256sum
#   -> put the hex in ADMIN_PASSWORD_HASH in .env
#   -> also set a long random ADMIN_TOKEN_SECRET
node src/server.js          # listens on http://127.0.0.1:3001
curl http://127.0.0.1:3001/health
```

Test (spawns the server on a temp DB, runs the full flow, deletes the DB):

```bash
npm test
```

## API

Base: `http://127.0.0.1:3001` locally, or `https://licence.<your-domain>` in production.

### App endpoints (no auth, rate-limited 60/min/IP)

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
curl -X POST localhost:3001/api/v1/admin/login \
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
  POST /check    {key, hardware_id}    ├──►│ Licence server (this folder)
  POST /usage    {key, hardware_id}  ──┘   │ SQLite: customers / keys / machines /
  POST /deactivate                         │ activations / renewals / usage_events
                                            └──  Admin CRUD above (Bearer token)
```

- Desktop app: set the server URL in the Tauri app env/config
  (`LICENCE_SERVER_URL`). App caches the last successful check
  (package, expiry, videos left) so it works offline up to 30 days.
- Admin panel: the trial admin artifact (`quan-ly-key-khach-hang-app-video-trader`)
  is **demo data only and not connected**. To connect it, point its API
  calls at this server's `/api/v1/admin/*` endpoints with the Bearer
  token from `/admin/login`, and remove its demo dataset.
- No other traffic: the server does no rendering, no TTS, no video work.

## Deploy on a VPS (still to do — not done here)

1. Rent a small VPS (1 vCPU / 1 GB RAM is enough for v1), Ubuntu 24.04.
2. Install Node.js 22+, copy this `server/` folder, set `.env`
   (`ADMIN_PASSWORD_HASH`, `ADMIN_TOKEN_SECRET`, `SEED_DEMO=false`,
   `PORT=3001`).
3. Run behind a reverse proxy with HTTPS (Caddy or Nginx + Let's Encrypt)
   on a domain, e.g. `https://licence.tradeclip.example` — never expose
   plain HTTP publicly, and never expose port 3001 directly.
4. Run as a service: `systemd` unit with `Restart=always`, logs to a file.
5. **Backup:** copy `data/licence.db` daily (e.g. cron + `scp`/object
   storage). The DB is one file — restore = stop server, replace file,
   start server. Test a restore before launch.
6. Point the desktop app + admin panel at the HTTPS URL.
7. Delete the demo seed rows (or start from a fresh DB with
   `SEED_DEMO=false`).

## Files

```
server/
  package.json          zero-dependency, scripts: start / test
  .env.example          every env var, no secrets inside
  src/server.js         HTTP server, all endpoints, rate limiting
  src/db.js             SQLite schema, packages, key gen, seed demo
  src/auth.js           admin login (env SHA-256 hash), HMAC tokens
  test/test-server.js   end-to-end test (temp DB, real server process)
  data/                 SQLite DB (created on first run, gitignored)
```

## Verified (2026-11-28, local)

`npm test` — 26 checks, all passing (see test output in the handoff):
health, admin login good/bad, admin stats without token rejected,
create customer + Pro 1m key, wrong key 404, activate on machine 1,
2nd machine 403 `machine_limit`, check, usage counting (2 videos → 98 left),
BYOK field rejected, lock → activate blocked, unlock, deactivate/transfer,
activate on new machine, renew (+1 month, +50 videos → limit 150),
key detail (machines/history/renewals), stats, masked key list,
expired key → activate blocked, revoke → activate blocked.

## Still needs a real VPS + domain + HTTPS

- Public deployment (VPS, domain, Caddy/Nginx + Let's Encrypt, systemd).
- Connecting the trial admin artifact to these endpoints (it is still demo).
- Connecting the Tauri desktop app's licence client to `LICENCE_SERVER_URL`
  (server stub exists in the app scaffold; the client call is a TODO there).
- A real backup/restore test on the VPS.
- Admin password rotation procedure (change `ADMIN_PASSWORD_HASH`, restart).
