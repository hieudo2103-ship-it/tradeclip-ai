# TradeClip AI — Real Desktop App (v1)

> **Quyết định 2026-11-28 21:09: CHỈ WINDOWS.** Bỏ macOS — app thật chỉ làm cho Windows (.exe/.msi, x64). Không build .dmg/.app, không ký/notarize Apple, không cần tài khoản Apple Developer. Quyết định này thay thế mục Windows + MacBook trước đó.

> **Status (2026-11-28, first real implementation pass — VERIFIED on Linux):**
> Frontend builds cleanly (`npm run build`: tsc + Vite, 22 modules);
> Rust backend compiles (`cargo check` clean, `cargo test` 11/11 pass,
> `cargo build` produces a 280 MB debug binary); render smoke test
> produces a real 1080×1920, 15 s, 30 fps MP4 (verified with ffprobe);
> licence client contract verified against the real licence server
> (`server/`) with a live activation test (valid key OK, expired key
> 403, same key on a 2nd machine 403 `machine_limit`).
> **Integration fix (2026-11-28, after the 3 workstreams landed):** the
> frontend Export button used to say the render backend "isn't present
> yet" — it now calls `tts_synthesize` (audio-first) then `render_video`
> end-to-end. Three contract mismatches between the workstreams were
> found by reading the code and fixed: (1) Rust called
> `render.py --project-json` but render.py only accepted `--project`
> file + required `--out` — now `--project-json` works, `--out`
> defaults to `out/<pair>-<timestamp>.mp4`, and the result includes
> `video_path` (verified: `--project-json` with no `--out` rendered a
> real 1080×1920, 15.0 s MP4); (2) Rust called `tts_bridge.py` without
> `--out`, which the bridge requires — Rust now passes
> `--out <temp>/tradeclip-voiceover.wav --timestamps`, and the bridge
> returns the `audio_path` + `duration_ms` aliases Rust reads;
> (3) render never received the voiceover audio — the project JSON
> now carries `audio_path` and render.py mixes it (with the hidden
> SFX) when present, silent video otherwise, never a fake voice.
> `cargo check` clean, `cargo test` 11/11 pass, `npm run build` clean
> after these fixes.
> **NOT yet:** no TTS models downloaded (bridge correctly refuses with
> a clear error), no Windows `.exe`/`.msi` or macOS `.dmg` built
> (needs Windows/Mac runners + signing), the desktop binary was not
> run with a display (this VM is headless — it panics on GTK init,
> expected), no real price/news source chosen, licence server not
> deployed live. See [CHECKLIST.md](CHECKLIST.md) for the real status
> per item.

App for Hiếu: a desktop tool that produces short vertical videos about
trading / forex (TikTok, YouTube Shorts, Facebook Page Reels).
The user installs it on their own machine; Hiếu only manages licence keys.

## Scope v1 (confirmed 2026-11-28)

- **Platforms:** Windows **and** macOS, installed per customer machine,
  offline-first. Windows: `.exe` / `.msi`. macOS: `.dmg` / `.app`,
  Apple Silicon (arm64) + Intel (x86_64). Full platform differences:
  signing/notarization, Gatekeeper, permissions, storage paths, installer
  size, build/release — see [docs/platforms.md](docs/platforms.md).
- **Framework:** Tauri 2 (Rust backend + web frontend), one codebase,
  two platform targets
- **Direction:** Hybrid Local-first
  - Core runs offline on the customer's machine, 0đ API cost:
    local Vietnamese TTS, local chart animation, local FFmpeg/HyperFrames
    rendering, local viral templates.
  - Cloud AI is optional only, via the customer's own API keys (BYOK).
    Hiếu does not pay API costs for customers.
- **App and API sales are SEPARATE products, outside each other.**
  Hiếu sells API keys separately (cheap source). The customer buys a key
  outside the app, then pastes it in the app. The app does NOT sell API
  credits / wallet / usage metering inside it.
- **Two parts, named by Hiếu:**
  1. **Cơ bản (Offline)** — local core, no API needed, standard videos
     with local TTS, chart, templates.
  2. **Chuyên sâu** — needs external API keys attached, makes more
     professional videos: AI script, Veo/Seedance B-roll/intro,
     premium voice/avatar, news video, upload analysis, clip splitting.
- **Licence-key gate:** no key activation = no app entry. The key IS the
  account (no separate email/password login). The real app checks the key
  via Hiếu's server; wrong/expired key = no entry.
  Client contract verified 2026-11-28 against `server/`
  (`POST {LICENCE_SERVER_URL}/api/v1/activate` with `{key, hardware_id}`,
  response fields `expires_at`/`videos_left`/`machines_quota` mapped to
  `expiry`/`videos_remaining`/`machine_count`); live test vs a local
  server instance passed (valid demo key activated, expired key 403,
  same key on a 2nd machine 403 `machine_limit`).
- **Flow (3 steps):**
  1. **Topic** — 1 compact row: pair select + topic select + length select,
     each opening a popup. 12 video types (see SPEC.md).
  2. **Preview & Sound ("Xem trước & Âm thanh")** — phone preview left,
     voice/music/sound setup right, single Play button under the video.
  3. **Export** — 1080×1920 (9:16) MP4 for TikTok / Shorts / Reels.
- **Trade-plan validator:** Entry must lie between SL and TP in the correct
  direction, current price must not have passed TP/SL, RR recalculated from
  real numbers, export blocked on violation. Required: lot, capital,
  % risk per trade (default 1%), $ risk auto-calculated from SL distance × lot,
  invalidation rule "cancel if H1 closes below X".
- **Per-user seed anti-duplicate:** licence key + date + pair seeds script/
  hook/CTA variation, so many users on the same day/pair do not produce
  identical videos. AI rewrites scripts from real news/price (Chuyên sâu),
  not reused sample lines.
- **Simulated-data flag:** when no real price is available, the preview must
  show "Dữ liệu mô phỏng" and the video is illustrative, not a trading signal.
- **Red-news filter:** do not enter a breakout if a red news event
  (CPI / Fed / NFP) is within 2 hours.

## Architecture (summary — full spec in SPEC.md)

```
┌─────────────────────────────────────────────────────────────┐
│  Tauri 2 app — Windows .exe/.msi · macOS .dmg/.app          │
│  ┌──────────────┐  ┌──────────────────────────────────────┐ │
│  │ Frontend     │  │ Rust backend (src-tauri)             │ │
│  │ (src/)       │  │  licence check · local TTS bridge    │ │
│  │ 3-step UI    │  │  chart data · FFmpeg/HyperFrames     │ │
│  │ voice/music  │  │  render · API key store (encrypted)  │ │
│  │ preview      │  │  file analysis · update check        │ │
│  └──────────────┘  └──────────────────────────────────────┘ │
│  Local models (downloaded at install / first run, NOT here) │
│    VieNeu-TTS v3 Turbo (primary, Apache-2.0)                │
│    KorvaTTS (secondary, Apache-2.0)                         │
│    faster-whisper (per-word caption timestamps)             │
│  Sidecars: FFmpeg (LGPL build), HyperFrames                 │
└─────────────────────────────────────────────────────────────┘
        │ licence check only (no rendering in the cloud)
        ▼
  Hiếu's licence server (to build — see CHECKLIST.md)
        │ optional BYOK cloud APIs (customer's own keys)
        ▼
  Gemini / ChatGPT / Claude / ElevenLabs / Seedance / …
  Veo 3.1 GA via Google Cloud only (no pasteable Veo key)
```

## Commercial-safe voice engines (verified 2026-11-28)

| Engine | Licence | Role |
|---|---|---|
| VieNeu-TTS v3 Turbo | Apache-2.0 | **Primary** — 25 preset voices, clone 3–8s, 48 kHz |
| KorvaTTS | Apache-2.0 | **Secondary** — Vietnamese + English code-switching, 10 voices |
| Valtec TTS (V-TTS) | **CC BY-NC 4.0 — non-commercial only** | **DO NOT SHIP** in paid app without author's written permission |
| VietTTS | models CC BY-NC | **DO NOT SHIP** |
| VietVoice-TTS | test only | test only |

## Project layout

```
trader-video-app/
├── README.md                  # this file
├── SPEC.md                    # technical specification
├── CHECKLIST.md               # what still needs real implementation
├── package.json               # frontend scripts (placeholder deps)
├── tauri.conf.json            # Tauri config (root copy, mirrors src-tauri/)
├── .gitignore
├── src/                       # frontend (web UI, Tauri WebView)
│   ├── index.html             # placeholder shell
│   ├── main.ts                # placeholder entry
│   ├── pages/                 # ActivationGate, Basic, Advanced
│   ├── components/            # TopicPicker, PreviewStudio, VoicePicker, …
│   ├── lib/                   # trade-plan, seed, api-detect, store
│   └── assets/
├── src-tauri/
│   ├── Cargo.toml             # placeholder — real deps to be added
│   ├── tauri.conf.json
│   └── src/main.rs            # placeholder — no real commands yet
├── docs/
│   └── api-detection.md       # corrected auto-detect rules (from trial)
└── scripts/
    └── README.md              # packaging / model-download scripts (to write)
```

## Setup (for a developer — NOT done yet)

> Do not run this expecting a working app. The steps below are the
> intended path; each one is still open (see CHECKLIST.md).

1. Install prerequisites:
   - Windows: Rust stable, Node.js LTS, Visual Studio C++ Build Tools,
     WebView2 runtime.
   - macOS: Rust stable, Node.js LTS, Xcode Command Line Tools
     (`xcode-select --install`). Apple Silicon Mac recommended for
     arm64 builds; Intel builds need an Intel Mac or cross-compile
     (see [docs/platforms.md](docs/platforms.md)).
2. `npm install` — installs Tauri CLI + frontend deps (versions TBD in
   `package.json` — currently placeholder ranges).
3. Download TTS models + FFmpeg sidecar — see `scripts/README.md`.
   Models are large (VieNeu weights ~330–750 MB) and are NOT in this repo.
   macOS sidecars: separate arm64 / x86_64 FFmpeg binaries.
4. Configure the licence server URL (env / config, no key in source).
   macOS: code-signing identity + notarization credentials are needed
   for release builds (Apple Developer account, paid) — see
   [docs/platforms.md](docs/platforms.md).
5. `npm run tauri dev` — dev run.
   `npm run tauri build` — installer for the current OS.
   `npm run build:win` / `npm run build:mac` — platform release builds
   (scripts to be written, see CHECKLIST.md).

## Licence key: per machine, not per user (v1 rule)

- A licence key is bound to a **machine** (Hardware ID), not to a person.
- Each package allows a fixed number of activated machines:
  Trial 7 days = 1, Pro 1 month = 1, Pro 1 year = 1, Team = 3.
- **1 key = 1 machine only (confirmed by Hiếu 2026-11-28).** A customer
  who wants the app on both a Windows PC and a MacBook needs 2 separate
  keys (or a Team key, which allows 3 machines). This is the v1 rule —
  see SPEC.md §3 for the transfer policy (1–2 transfers/year, old
  machine deactivated first).
- The key itself is the same string on both platforms; activation,
  expiry, and machine count are checked against Hiếu's licence server.

## Key rules carried over from the trial

- Voice selection is ONE section ("Giọng đọc"): one select field with a
  dropdown arrow → popup listing voices, each with a listen-test button.
  Picking a voice applies it immediately. No separate apply section.
- SFX (card-swipe / money-down / final ting-ting) are NEVER shown on the
  page. They are mixed into the exported video's audio track only.
- The word "karaoke" / "biểu đồ thật H1" must NEVER appear inside the
  video frame. Captions show only the spoken text.
- Captions are voice-first (CapCut-style): create the TTS audio first,
  take real per-word timestamps from that audio (faster-whisper), then
  align captions — never pre-calculated time or fixed even splits.
- Video length follows content: Auto (default) or 15 / 30 / 45 / 60 / 90 s.
  Auto is locked to stated ranges: pattern 30–45 s, news 45–60 s.
- News videos must cite source name + link + publish time in the video
  and description. No source = do not use. No fabricated news.
- API auto-detect: see `docs/api-detection.md` — generic `sk-` is NOT
  always ChatGPT; check long prefixes first; Veo has no pasteable key.
- No API keys, licence keys, or secrets are stored in this repo. Ever.

## Related

- Web trial prototype (separate, untouched by this project):
  artifact slug `ban-chay-thu-nghiem-app-video-trader`
- Admin panel for keys/customers (separate trial artifact):
  slug `quan-ly-key-khach-hang-app-video-trader`
- Deep GitHub research: `~/workspace/research_notes/github-ai-video-tools-deep-research-20261128-0505/`

## Build .exe trên GitHub Actions (Windows, không cần máy Windows)

1. Tạo repo GitHub mới (private cũng được), push toàn bộ thư mục này lên.
2. Vào tab **Actions** của repo → chọn **"Build Windows (.exe/.msi)"** → **Run workflow**.
3. Chờ build xong (khoảng 10-20 phút lần đầu), vào run đó → **Artifacts** → tải **"TradeClip-Windows"** về, trong đó có file `.exe` (NSIS) và `.msi` (WiX).
4. Cài thử trên máy Windows thật. Windows SmartScreen có thể hiện cảnh báo vì app chưa ký code — bấm "More info" → "Run anyway".

Lưu ý: bản build này chưa có model TTS (VieNeu/Korva chưa tải), nên video xuất ra sẽ không có giọng đọc cho tới khi chạy `scripts/download-models.ps1` trên máy build hoặc bundle model vào installer (xem CHECKLIST).

## Bản cài "full" — cài xong dùng luôn (từ 2026-11-29)

Khách cài xong KHÔNG phải cài thêm Python / FFmpeg / model bằng tay.

**Cái gì đi kèm installer (~113 MB):**
- Thư mục `python/` (TTS bridge, render, SFX, chart data) qua `resources` trong `src-tauri/tauri.conf.json`.
- `ffmpeg.exe` (~132 MB, LGPL 9.1 static của BtbN/FFmpeg-Builds). File này bị gitignore nên **không push lên GitHub được** — workflow GitHub Actions tự tải lúc build (bước "Download FFmpeg"), kiểm tra SHA-256 của file zip và kiểm tra `ffmpeg -version` không có cờ GPL/non-free. `ffprobe.exe` không đóng gói — `render.py` tự đọc thông tin video bằng `ffmpeg -i` khi không có ffprobe. Không dùng gyan.dev 9.1 "essentials": bản đó chứa `--enable-gpl`, không phải LGPL.

**Cái gì app tự tải ở lần chạy đầu (màn hình "Cài đặt lần đầu", hiện trước màn hình kích hoạt key):**
- Python 3.12.10 embeddable (~10,6 MB) + pip + bộ thư viện tối thiểu (29 wheel, 117 MB: onnxruntime, faster-whisper, Pillow, numpy, soundfile, requests + `vieneu==3.8.5` / `korvatts==0.1.3` / `faster-whisper==1.2.1` cài `--no-deps`).
- Giọng VieNeu v3 Turbo int8 (~158 MB) + codec MOSS (~86 MB) — bắt buộc.
- faster-whisper base (~141 MB) — mặc định chọn, để phụ đề theo timing từng từ thật.
- Tùy chọn: KorvaTTS (~382 MB), VieNeu fp32 (~453 MB, chỉ khi int8 bị méo tiếng trên CPU không có VNNI).
- Tổng lần tải đầu bắt buộc ≈ **374 MB** (Python + wheel + VieNeu int8 + codec); cộng whisper mặc định ≈ **515 MB**. Tất cả model nếu tải hết ≈ 785 MiB.

**Vì sao không đóng gói Python + model kèm installer:** đã đo thực tế — 117 MB wheel cài xong thành ~524 MB trên ổ đĩa; cộng model ~785 MB + FFmpeg 105 MB thì installer sẽ >900 MB, GitHub Actions artifact + upload qua browser không chịu nổi. Tải lần đầu trong app là lựa chọn đã chốt (xem `python/setup_manifest.json` — tên file + kích thước đã xác minh trên Hugging Face ngày 2026-11-29; model kiểm tra bằng đúng kích thước, HF không công bố SHA-256 từng file).

**Code liên quan:** lệnh Rust `setup_status` / `setup_run` (`src-tauri/src/setup.rs`, sự kiện tiến trình `setup-progress`), màn hình frontend `src/pages/Setup.ts` (móc vào `src/main.ts` trước key gate; mở lại từ popup tài khoản → "Cài đặt lần đầu"). Script tải tay cho dev: `scripts/download-models.ps1` / `.sh` (sinh từ manifest bằng `scripts/generate-download-scripts.py`).

**Chưa kiểm chứng (chờ build Windows trên GitHub Actions):** toàn bộ luồng setup thật trên Windows (tải Python embeddable + pip install, tải model, `setup_run`), màn hình Setup hiển thị, ffmpeg đóng gói, voiceover thật + render MP4 thật.
