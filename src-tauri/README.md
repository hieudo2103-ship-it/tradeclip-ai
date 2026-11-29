# src-tauri — Rust backend (Tauri 2)

Real backend for TradeClip AI (Windows + macOS). See `../../README.md`,
`../../SPEC.md`, `../../docs/platforms.md`, `../../docs/api-detection.md`.

## Build

```sh
cargo check   # fast type-check (needs Rust stable + network for crates)
cargo test    # unit tests: API detection rules, key format, hardware-id hash
cargo build   # debug binary
npm run tauri dev    # from project root (frontend agent owns src/)
npm run tauri build  # installer for the current OS
```

> Rust was NOT installed in the session that wrote this backend, so the
> code is written but NOT compiled yet. Run `cargo check` and fix any
> errors before the first real build.

## Commands (frontend invokes these via Tauri `invoke`)

| Command | Notes |
|---|---|
| `app_version()` | `{name, version, platform, arch}` |
| `get_hardware_id()` | SHA-256 hash only — never raw identifiers |
| `licence_activate(key)` | See Licence below |
| `licence_status()` | Stored status + offline-grace flag |
| `licence_logout()` / `licence_deactivate()` | Clear stored licence + keyring entry |
| `store_secret / get_secret / delete_secret` | OS keyring (Credential Manager / Keychain); secrets are never logged |
| `tts_synthesize(text, voice, speed, engine)` | Spawns `python/tts_bridge.py`; errors (never fake audio) if bridge/model missing |
| `render_video(project_json)` | Spawns `python/render.py`; validates duration 15–90 s |
| `api_detect(key)` | Prefix rules from `docs/api-detection.md`; no Veo key type |
| `open_export_folder(path)` | Via tauri-plugin-opener |

## Licence

- Key IS the account. No activation = no app entry (gate in frontend).
- 1 key = 1 machine. The client sends `hardware_id` on every check;
  the server is the source of truth for package / expiry / machine count.
- Server URL comes from env `LICENCE_SERVER_URL` only — never in source.
  Without it, `licence_activate` returns a clearly-marked **stub**
  (`activated: false`, `status: "stub"`, Vietnamese message) and fails
  closed. The URL is the server origin WITHOUT the `/api/v1` prefix
  (e.g. `https://licence.tradeclip.example`); the client appends `/api/v1`.
- Server contract — VERIFIED 2026-11-28 against `server/src/server.js`
  (Node + SQLite, tested 26/26 local) and the Cloudflare Worker version
  in `server-cloudflare/` (same API/schema):
  `POST {LICENCE_SERVER_URL}/api/v1/activate` with `{key, hardware_id}` →
  200 `{ ok, package, package_label, status, expires_at, videos_used,
  videos_limit, videos_left, machines_quota, machine_registered,
  online_check_every_days, offline_grace_days }`; errors `{ error, message }`
  (Vietnamese). Also `/api/v1/check`, `/api/v1/usage`, `/api/v1/deactivate`.
  The client maps `expires_at` → `expiry`, `videos_left` (or
  `videos_limit - videos_used`) → `videos_remaining`,
  `machines_quota` → `machine_count`, and `ok:true` + status `active` →
  activated. HTTP errors map to Vietnamese messages
  (401 wrong key, 403 locked / quota, 409 already on another machine,
  410 expired, 429, 5xx); the server's own `message` is preferred.
- Offline grace (SPEC.md §3): stored activation stays valid 30 days
  after the last successful check, flagged `offline_grace: true` once
  the last check is older than 7 days; after 30 days the app locks
  until a fresh online check.
- Licence status is stored in `licence.json` (tauri-plugin-store); the
  key itself lives only in the OS keyring (`com.tradeclip.app` /
  `licence-key`).

## Hardware ID

`compute_hardware_id()` (in `src/main.rs`) hashes OS + arch + any
readable OS machine-id file (`/etc/machine-id`,
`/var/lib/dbus/machine-id`) + hostname. Only the SHA-256 hex is ever
returned or sent.

- `sysinfo` was deliberately NOT added as a dependency: it exposes no
  stable cross-platform machine UUID, only hostname/CPU/OS info.
- **Must be verified on real Windows + macOS before release**
  (CHECKLIST.md §5/§7/§8). Expected platform additions: Windows machine
  GUID from the registry, macOS IOPlatformUUID via IOKit. Until then the
  id may change after an OS reinstall / hostname change, and two machines
  could theoretically collide if they share OS+arch+hostname with no
  machine-id file.

## Python bridges (owned by another workstream)

`tts_synthesize` / `render_video` spawn the bridges; the backend only
parses their JSON stdout. Search order for each script:
env override (`TRADECLIP_TTS_BRIDGE` / `TRADECLIP_RENDER_SCRIPT`) →
`<resource_dir>/python/<script>` → `<cwd>/python/<script>` →
`<exe_dir>/../../../python/<script>`. Python binary: `python3`, falling
back to `python`.

Bridge contract (stdout = exactly one JSON object; logs → stderr):

- `tts_bridge.py --text … --voice … --speed … --engine …` →
  `{"audio_path": "...", "duration_ms": 12345, "engine": "vieneu", "voice": "..."}`
- `render.py --project-json '{...}'` →
  `{"video_path": "...", "duration_s": 30, "width": 1080, "height": 1920}`

If a bridge or its models are missing, the command returns a Vietnamese
error telling the user to run `scripts/download-models` /
`scripts/download-ffmpeg`. The backend never synthesises fake audio or
a fake video and calls it real.

## Signing (macOS / Windows)

- `tauri.conf.json` has NO `signingIdentity` key on purpose: the Apple
  Developer ID identity is set in CI secrets, never in this repo
  (docs/platforms.md §2). Same for notarization credentials.
- macOS `Info.plist` keeps `NSMicrophoneUsageDescription` (Vietnamese)
  and `minimumSystemVersion` 11.0. The camera usage key was removed —
  the app does not use the camera.
- `bundle.resources` is empty: no FFmpeg sidecars or TTS models are
  bundled in this skeleton. Add real resource paths when
  `scripts/download-ffmpeg` / `scripts/download-models` land; never
  reference `TODO: …` strings as resources.
- `bundle.targets` stays `["nsis", "msi", "dmg", "app"]`.
- Known gap: `bundle.windows.nsis.installerIcon` points to
  `icons/icon.ico`, which does not exist yet — the frontend/packaging
  workstream must add the icon files or the Windows installer build
  will fail.

## Dependencies (Cargo.toml)

tauri 2 (`shell-open`), tauri-plugin-opener 2, tauri-plugin-store 2,
keyring 3, serde 1, serde_json 1, reqwest 0.12 (`json`, `rustls-tls`),
tokio 1 (`full`), sha2 0.10, chrono 0.4. Release profile:
`lto=true, codegen-units=1, strip=true`. No secrets, no keys in code.
