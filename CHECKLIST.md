# CHECKLIST.md — What still needs real implementation

> **Quyết định 2026-11-28 21:09: CHỈ WINDOWS.** Bỏ macOS — app thật chỉ làm cho Windows (.exe/.msi, x64). Không build .dmg/.app, không ký/notarize Apple, không cần tài khoản Apple Developer. Quyết định này thay thế mục Windows + MacBook trước đó.

> Status 2026-11-28 (first real implementation pass, verified on Linux):
> frontend builds, Rust backend compiles + tests pass, render smoke test
> produces a real 1080×1920 MP4, licence client verified against the
> real server with a live activation test. No `.exe`/`.dmg` exists yet
> and the app has NOT run with a display. Do not claim the app is built
> or running until every item here is checked off and tested on a real
> Windows PC and a real Mac.

## 1. Project setup

- [x] Install Rust + Node.js + Tauri CLI — DONE on Linux 2026-11-28:
      Rust 1.100.1 (rustup), Node 24.22, npm 10.9; system libs
      libwebkit2gtk-4.1 + libgtk-3 installed via apt (needed a
      libzstd1 downgrade to the Ubuntu stock version — VM-specific).
      `cargo check` clean, `cargo test` 11/11, `cargo build` OK.
      `npm run tauri dev` NOT yet verified (needs a display; this VM
      is headless — the debug binary panics on GTK init, as expected).
- [x] Pin real dependency versions in `package.json` and
      `src-tauri/Cargo.toml` — DONE: vite ^6, typescript ^5,
      @tauri-apps/cli ^2, @tauri-apps/api ^2; tauri 2, opener/store/
      keyring 3, reqwest 0.12, tokio 1, sha2, chrono. Fixed 2026-11-28:
      Tauri 2 has no `shell-open` feature; `bundle.macOS.infoPlist`
      is a file path, not an inline map (now `src-tauri/Info.plist`).
- [x] Decide frontend stack (vanilla TS in skeleton vs React/Vue/Svelte)
      and wire the build accordingly. — DONE: vanilla TS + Vite,
      `npm run build` = `tsc --noEmit && vite build`, 22 modules,
      output in `dist/`.
- [ ] Set up CI: build Windows `.exe`/`.msi` and macOS `.dmg` (arm64 +
      x86_64) on every release tag — see docs/platforms.md.
      NOT done: no Windows/Mac runner, no signing/notarization.

## 2. TTS (local, offline core)

- [ ] Download VieNeu-TTS v3 Turbo weights (~330–750 MB) — NOT in repo.
      Decide: bundle in installer vs download on first run.
      `scripts/download-models.sh` / `.ps1` written (not run).
- [ ] Download KorvaTTS weights; verify Vietnamese + English
      code-switching on forex terms.
- [x] Build the local TTS bridge (Python/ONNX sidecar or Rust binding);
      measure RTF on a low-end Windows PC and on a base MacBook.
      — PARTLY DONE 2026-11-28: `python/tts_bridge.py` implemented
      (CLI + JSON, `--check` / `--list-voices` / `--text --voice
      --engine --speed --out`). `--check` verified: correctly reports
      no models installed (onnxruntime/faster-whisper absent) and
      exits with a clear "download_models" error instead of fake audio.
      RTF measurement NOT done (needs models + real hardware).
- [ ] Implement voice-clone from a 3–8 s sample (VieNeu).
      Bridge has the interface; no model to test against yet.
- [ ] Implement faster-whisper per-word timestamps from finished TTS audio.
      Bridge code written (uses faster-whisper when installed, else
      duration-proportional fallback clearly marked simulated).
      faster-whisper NOT installed; NOT verified end-to-end.
- [x] Do NOT ship Valtec / VietTTS (CC BY-NC). If Valtec is ever wanted,
      read its LICENSE file directly and get the author's written permission.
      — DONE: bridge refuses Valtec/VietTTS engines, `--check` lists
      them as blocked with the CC BY-NC reason.

## 3. Chart + price data

- [ ] Choose a real H1 candle price source (provider, cost, rate limits,
      licence for redistribution in videos). — NOT done; needs Hiếu.
- [x] Implement chart data fetching + caching + "Dữ liệu mô phỏng" flag.
      — DONE in `python/chart_data.py`: fetches when `PRICE_API_URL`
      is set, otherwise deterministic simulated candles (seeded by
      pair+date) flagged `simulated=true` with source + fetch time.
- [x] Implement TradingView-style chart render (candles, wicks, EMA 9,
      volume, Entry/SL/TP lines, price/time axes).
      — DONE in `python/render.py` (Pillow) + `src/components/
      PreviewStudio.ts` (canvas preview). Verified in the smoke-test
      MP4 (1080×1920, 15 s).
- [ ] Implement red-news filter data source (economic calendar API).

## 4. Rendering

- [ ] Bundle FFmpeg LGPL sidecar: Windows `ffmpeg.exe`, macOS arm64 +
      x86_64 binaries. Verify LGPL compliance (source offer).
      System FFmpeg 8.1 (libx264 + AAC) used for dev on Linux only.
- [x] Integrate HyperFrames; render a first real 1080×1920 MP4 end-to-end.
      — DONE with the documented fallback, NOT HyperFrames:
      `python/render.py` draws frames with Pillow (2 fps keyframes)
      and encodes with FFmpeg libx264/AAC. Smoke test verified:
      `out/smoke-test.mp4`, 1080×1920, 30 fps, 15.000 s, 555 KB,
      ffprobe `dimensions_1080x1920: true`, `duration_matches: true`,
      14.2 s total (2.7 s draw + 11.3 s encode). Audio in the smoke
      test is a generated tone standing in for real TTS (no model yet).
      HyperFrames integration itself is still TODO.
- [x] Wire the frontend Export button to the real render path
      (frontend → Rust `render_video` → `python/render.py` + FFmpeg).
      — DONE 2026-11-28 (integration fix after the 3 workstreams):
      Export now runs `tts_synthesize` first (audio-first, CapCut-style),
      then `render_video` with the full project JSON (pair, topic, layout,
      duration, 4 caption segments, Entry/SL/TP/current, chart speed,
      music BPM, seed, `audio_path`). Three cross-workstream contract
      mismatches fixed in the same pass: `render.py` now accepts
      `--project-json`, defaults `--out`, and returns `video_path`;
      `tts_bridge.py` returns `audio_path` + `duration_ms`; Rust
      `tts_synthesize` passes `--out` + `--timestamps` and forwards the
      real word timestamps. Verified: `npm run build` clean,
      `cargo check` clean, `cargo test` 11/11 pass, and the exact Rust
      call (`--project-json`, no `--out`) rendered a real 1080×1920,
      15.0 s MP4 with `video_path` returned (silent — no TTS model yet,
      no fake voice invented).
- [x] Mix SFX (swipe / money-down / ting-ting) into the exported audio.
      — DONE in `python/sfx.py` (numpy-synthesised WAVs + ffmpeg mix);
      SFX are never shown in the UI. Verified as part of the render
      pipeline (smoke test notes the SFX mix path).
- [ ] Bundle real Pixabay music tracks + SFX files offline
      (trial uses Web Audio synthesis only — not shippable).
- [ ] Verify exported MP4 plays correctly on TikTok / Shorts / Reels.

## 5. Licence server + admin (Hiếu's server — biggest missing piece)

- [x] Build a lightweight licence server — DONE 2026-11-28 in `server/`
      (Node + SQLite, zero deps): key generation, activation, Hardware-ID
      binding, machine quota, expiry, lock/revoke, renewal, periodic check.
      `npm test` in `server/`: 26/26 checks pass.
- [x] Decide the key format and the transfer policy (1–2/year).
      Format `AVT-XXXX-XXXX-XXXX`; 1 key = 1 machine (Team = 3);
      transfers 1–2/year, old machine deactivated first.
- [ ] Build the real admin panel (the trial admin artifact is demo data
      only): connect it to `server/` `/api/v1/admin/*` endpoints.
- [ ] Decide hosting + backup for the licence server; what happens if
      the server is down (grace period — see SPEC.md §3). VPS + domain +
      HTTPS steps are documented in `server/README.md`; not deployed yet.
- [x] Connect the Tauri desktop app's licence client to `server/`
      (`LICENCE_SERVER_URL`) — DONE 2026-11-28: client contract fixed
      to match `server/src/server.js` (`/api/v1/activate`, fields
      `expires_at`/`videos_left`/`machines_quota` mapped) + unit test
      (11/11 pass). Live test vs a local server instance: valid demo
      key activated (`ok:true`, Pro 1 tháng, `videos_left: 100`);
      same key on a 2nd machine → 403 `machine_limit`; expired key →
      403 `expired`; wrong key → 404 `invalid_key`; `/api/v1/check` OK.
      Transfer flow itself NOT yet tested end-to-end.

## 6. APIs (Chuyên sâu, BYOK)

- [x] Implement paste-key + auto-detect per docs/api-detection.md.
      — DONE in frontend `src/lib/api-detect.ts` AND Rust `api_detect`
      command (corrected rules; Rust unit tests: Claude before generic
      sk-, ElevenLabs 48-hex, Gemini AIza, OpenAI long prefixes,
      generic sk- never hard-locked to ChatGPT, ark = maybe ModelArk +
      region, unknown = addable, NO Veo key type).
- [ ] Implement the 4-step API check (connection, auth, model list,
      test request) and show usable models after check.
- [x] Implement encrypted local storage of API keys (per-OS paths —
      see docs/platforms.md), masked display, Change/Delete, duplicate block.
      — DONE: Rust `store_secret`/`get_secret`/`delete_secret` via
      keyring (Credential Manager / Keychain); licence key in keyring
      only, status in tauri-plugin-store; frontend `store.ts` handles
      masked display + duplicate block. NOT tested on real
      Windows/macOS keychains yet.
- [ ] Implement news fetch + royalty-free image fetch (Unsplash/Pexels/
      Pixabay) with source citation.
- [ ] Implement upload photo/video analysis (vision API) and
      long-video split/score/filter (OpenShorts-style pipeline).
- [ ] Veo via Google Cloud only — implement Cloud setup guidance in-app;
      do NOT present Veo as a pasteable key.

## 7. macOS-specific — ĐÃ BỎ 2026-11-28 (chỉ Windows, không làm mục này)

- [ ] Apple Developer account (paid) for signing + notarization.
- [ ] Configure code signing + notarization in the Tauri build;
      test Gatekeeper on a clean Mac (no "damaged app" error).
- [x] Add macOS permission prompts: microphone (voice clone recording),
      files/folders (upload music/media, export folder).
      — DONE in config: `src-tauri/Info.plist` with
      `NSMicrophoneUsageDescription` (Vietnamese), referenced from
      `tauri.conf.json` (`infoPlist` is a file path in Tauri 2.7).
      NOT tested on a real Mac.
- [ ] Verify key/API storage paths on macOS
      (`~/Library/Application Support/…`, Keychain for secrets).
- [ ] Build + test both arm64 (Apple Silicon) and x86_64 (Intel) .dmg.
- [ ] Test the updater on macOS (signed bundle replacement).

## 8. Windows-specific

- [ ] Code-sign the Windows installer (certificate) to avoid
      SmartScreen warnings.
- [ ] Test on a clean Windows 10/11 PC, including a low-end PC
      (TTS + render performance).
- [ ] Verify key/API storage paths on Windows
      (`%APPDATA%`, Windows Credential Manager for secrets).

## 9. Quality / release

- [ ] Test the full 3-step flow for all 12 video types, on Windows
      and on macOS.
- [x] Test the trade-plan validator (valid plan, invalid plan, export block).
      — DONE as unit logic: `src/lib/trade-plan.ts` implements the
      validator with the verified numbers (Entry 2650.0 / SL 2639.4 /
      TP 2671.2 / current 2645.2, RR 1:2, $21.20/$42.40, real risk
      1.06% after lot rounding). UI-level export-block test NOT done.
- [ ] Test voice + caption sync (gold-highlighted word = spoken word).
      Blocked: no TTS model installed, so no real voiceover exists yet.
- [ ] Test audio: voice + music + SFX all heard in preview and in export.
      Blocked: no TTS model; SFX mix path exists in `python/sfx.py`.
- [x] Test the key gate: no key = no entry; logout locks the app again.
      — DONE at the command level: `licence_activate` fails closed
      with a stub when no server is configured; `licence_logout` /
      `licence_deactivate` clear store + keyring. Live server
      activation verified (see §5). Full UI gate test needs a display.
- [ ] Write the user guide (Vietnamese) + the "how to get a key" note.
- [x] Decide pricing/packages and the key machine quotas (Trial/Pro/Team).
      — DONE: Trial 7d = 1 machine, Pro 1m = 1, Pro 1y = 1, Team = 3;
      **1 key = 1 machine only** (confirmed by Hiếu 2026-11-28).
