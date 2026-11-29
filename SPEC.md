# SPEC.md — TradeClip AI, Real Desktop App v1 (Technical Specification)

> **Quyết định 2026-11-28 21:09: CHỈ WINDOWS.** Bỏ macOS — app thật chỉ làm cho Windows (.exe/.msi, x64). Không build .dmg/.app, không ký/notarize Apple, không cần tài khoản Apple Developer. Quyết định này thay thế mục Windows + MacBook trước đó.

> Status: **specification + skeleton only**. No module below is implemented
> yet. Anything marked TODO is open work — see CHECKLIST.md.
> Platforms: **Windows + macOS** (Tauri 2). Direction: **Hybrid Local-first**
> (unchanged). Language of the app UI: Vietnamese.

## 1. Product summary

Desktop app that produces short vertical (1080×1920, 9:16) videos about
trading/forex for TikTok, YouTube Shorts, Facebook Page Reels.
Installed on the customer's own machine. Hiếu manages licence keys only;
he does not run rendering for customers.

### 1.1 The 12 video types (Cơ bản, Step 1 topic popup)

Each type has its own script, layout/frame, suggested length. All share
the same 3-step flow, voice/music, preview and export.

| # | Type | Layout | Suggested length |
|---|---|---|---|
| 1 | Bull Flag | Chart + Entry/SL/TP | Auto 30–45 s |
| 2 | Double Bottom | Chart + Entry/SL/TP | Auto 30–45 s |
| 3 | Myth-Buster (phá tin đồn) | Chart + text cards | Auto 30–45 s |
| 4 | 1 Lệnh 1 Bài Học | Chart + Entry/SL/TP | Auto 30–45 s |
| 5 | Tin 30 s | News card + chart | 15–20 s |
| 6 | Thuật Ngữ | Big text cards, no chart | Auto 30–45 s |
| 7 | So sánh 2 cặp tiền | Split screen, 2 charts | 45 s |
| 8 | Giải thích thuật ngữ (không chart) | Big text cards | 30 s |
| 9 | Tổng kết phiên | Summary table | 30–45 s |
| 10 | Cảnh báo tin tức / lịch kinh tế | Calendar frame | 15–30 s |
| 11 | Sai lầm thường gặp | Checklist of mistakes | 30–45 s |
| 12 | Tâm lý giao dịch | Quote frame | 30 s |

Pairs (v1): XAUUSD, EURUSD, BTCUSD, GBPUSD. Timeframes: entry H1/M15,
trend confirmation H4/D1. Sessions: London / New York.

### 1.2 Flow (3 steps)

1. **Topic** — one compact row: pair select + topic select + length
   select, each opening a popup. Trade plan hidden behind one small
   shield icon (tap to show/hide). "Hôm nay có gì mới" + script detail
   behind "Xem thêm".
2. **Preview & Sound ("Xem trước & Âm thanh")** — phone preview left,
   voice/music/sound setup right, single Play button under the video.
   Right side is setup only.
3. **Export** — 1080×1920 MP4, TikTok / Shorts / Reels variants,
   caption + hashtags copy.

## 2. Architecture

```
Frontend (src/, web UI in Tauri WebView)
  pages: ActivationGate · Basic (3 steps) · Advanced
  components: TopicPicker · PairPicker · LengthPicker · TradePlanIcon
              PreviewStudio · VoicePicker · MusicPicker · Timeline
  lib: trade-plan · seed · api-detect · store · captions · beat-sync
        │
        │ Tauri commands (invoke)
        ▼
Rust backend (src-tauri/src/)
  commands: licence · tts · chart · render · api_keys · files · update
  services: LicenceClient · TtsEngine · ChartData · RenderEngine
            ApiKeyStore · NewsClient · MediaAnalyzer
        │
        ├─ Local (offline): VieNeu/Korva TTS, faster-whisper,
        │   FFmpeg + HyperFrames sidecars, templates, music (Pixabay, bundled)
        └─ Network (only when needed): licence server, price/news APIs,
            customer BYOK cloud APIs (Gemini/Claude/ChatGPT/…)
```

### 2.1 Modules

| Module | Responsibility | State |
|---|---|---|
| `licence` | Key gate, activation, periodic check, machine binding | TODO |
| `tts` | Local VieNeu (primary) / Korva (secondary) synthesis, voice presets, clone 3–8 s sample, per-word timestamps via faster-whisper | TODO |
| `chart` | Real H1 candles (price API), TradingView-style render, EMA 9, volume, Entry/SL/TP lines, chart speed 1x/1.5x/2x | TODO |
| `render` | HyperFrames (HTML/CSS/JS → MP4 via FFmpeg), captions, SFX mix, beat sync, 1080×1920 export | TODO |
| `script` | Daily script rotation, per-user seed, marketing hook/CTA, Chuyên sâu AI script via BYOK Claude/Gemini | TODO |
| `api_keys` | Paste key, auto-detect (see docs/api-detection.md), check, masked save, list, re-check/change/delete, duplicate block | TODO |
| `news` | Fetch latest forex news + royalty-free images (Unsplash/Pexels/Pixabay), source+link+time required, news-video builder | TODO |
| `media` | Upload photo/video, vision analysis, clip split/score/filter | TODO |
| `music` | Built-in Pixabay tracks + user-uploaded tracks, beat analysis, beat sync toggle | TODO |
| `update` | Check version.json, download update, never delete licence/API keys, never update while rendering | TODO |
| `store` | Encrypted local storage: licence, API keys, settings | TODO |

### 2.2 Data flow — making one video (Cơ bản)

1. User picks pair + topic + length (Step 1). Trade plan is validated
   (see §4). Per-user seed = hash(licence key + date + pair).
2. Script is generated from templates + seed (offline) or by AI
   (Chuyên sâu, BYOK). Daily variation: script bank rotates by day;
   "Hôm nay có gì mới" lists 2–3 concrete daily changes.
3. TTS audio is created FIRST (local VieNeu/Korva). faster-whisper
   recognises the finished audio → per-word timestamps.
4. Captions are aligned to those real timestamps (CapCut-style).
   Never pre-calculated time or fixed even splits.
5. Chart is drawn from real H1 candle data (or flagged simulated data).
   Chart animation speed is remapped only for chart progress, so it
   cannot drift from voice/captions.
6. Music beat map is computed; segment changes, caption changes,
   breakout candles and SFX are synced to the beat (toggle on/off).
7. Render: HyperFrames + FFmpeg → 1080×1920 MP4. SFX (card-swipe at
   entry, money-down at TP, final ting-ting) are mixed into the exported
   audio track. SFX are never shown on the page.
8. Export is blocked if the trade-plan validator fails.

## 3. Licence / key flow

- **Key IS the account.** No email/password registration in the app.
- **Gate:** on launch, blocking activation screen. No activation =
  no access to Cơ bản / Chuyên sâu, no video creation.
- **Activation:** customer enters the key issued by Hiếu → app sends
  key + Hardware ID to Hiếu's licence server → server returns package,
  expiry, remaining videos, activated-machine count → app unlocks.
  Wrong / expired / locked key = no entry, clear message.
- **Machine binding (v1 rule):** a key is bound per machine (Hardware ID).
  Package machine quota: Trial 7 days = 1, Pro 1 month = 1,
  Pro 1 year = 1, Team = 3.
  **1 key = 1 machine only (confirmed by Hiếu 2026-11-28).** The same
  key cannot be activated on both Windows and MacBook — a customer who
  wants both needs 2 separate keys (or a Team key, which allows
  3 machines). Transfers: 1–2 per year, old machine deactivated first
  (via admin panel or in-app "deactivate this machine").
- **Periodic check:** online check every 7 days; app works offline up to
  30 days after last successful check, then locks until re-checked.
  (Exact numbers are a policy decision — confirm with Hiếu before release.)
- **In-app account:** top-right icon popup shows package, expiry,
  videos used/remaining, masked key, Change key / Renew / Logout.
  Logout locks the app back to the activation screen.
- **Admin (separate, Hiếu only):** create keys by package, list keys
  (customer, package, created/expiry, status, machines, videos used/
  remaining), lock/unlock, renew, revoke/delete, change key, search/filter,
  customer detail, overview stats. Trial admin artifact exists separately;
  the real admin needs Hiếu's own server (see CHECKLIST.md).
- **Keys are never stored in source code, never in this repo.**

## 4. Trade-plan validator (must pass before export)

- Entry must lie between SL and TP in the correct direction
  (long: SL < Entry < TP; short: TP < Entry < SL).
- Current price must not have passed TP/SL and must be on the correct
  side of Entry (not already past it).
- RR recalculated from real numbers and displayed; RR ≥ 1:2 recommended.
- Required fields: lot, capital, % risk per trade (default 1%),
  $ risk auto-calculated from SL distance × lot (never hand-typed),
  invalidation rule "cancel if H1 closes below/above X".
- Trader depth: trend timeframe H4/D1, entry timeframe H1/M15,
  session (London/New York), ATR(14), spread, 8-item pre-trade checklist.
- On violation: block export, toast error, open the trade-plan panel.
- Non-trade video types (glossary, psychology, mistakes, recap,
  news-alert) do not call for entry — validator runs in "observe" mode.

## 5. TTS

- **Primary: VieNeu-TTS v3 Turbo** (Apache-2.0). 48 kHz, 25 preset voices,
  instant cloning from 3–8 s clip, streaming first audio ~115 ms,
  RTF 0.01–0.02 GPU / ~0.5 CPU ONNX, OpenAI-compatible API.
  Weights ~330–750 MB (download at install / first run, NOT in repo).
- **Secondary: KorvaTTS** (Apache-2.0). Vietnamese-first code-switching
  (Vietnamese with English/brand/tech terms), ONNX Runtime, 44.1 kHz,
  10 voices (5 male / 5 female). Voice cloning is roadmap, not available.
- **DO NOT SHIP:** Valtec TTS (CC BY-NC 4.0, non-commercial only —
  commercial use needs author's written permission), VietTTS models
  (CC BY-NC). VietVoice-TTS: test only.
- **Trial voices are NOT the real voices:** the web trial uses the
  browser Web Speech API (simulated). Real app audio comes from the
  local Python/ONNX TTS models.
- **Voice picker:** one select field → popup listing voices, each with a
  listen-test button; picking applies immediately. Speed 0.5x–2.0x.
- **Caption sync:** voice audio first → faster-whisper per-word
  timestamps → captions aligned to real timing. No drift by design.

## 6. Chart

- Real H1 candles from a price source (provider TBD — see CHECKLIST.md).
  Simulated data must be flagged "Dữ liệu mô phỏng" on the preview.
- TradingView / MT4/MT5 style: green/red candles with wicks, grid,
  price axis right with current-price label, time axis below (hours),
  volume below, EMA 9, Entry/SL/TP dashed lines with price labels.
- No "biểu đồ thật H1" label and no "karaoke" label inside the video frame.
  H1 may only appear small on the time axis, like a real chart.
- Chart speed 1x / 1.5x / 2x, default 1.5x; speed remaps chart progress
  only, never the voice/caption clock.
- Caption line breaks: by phrase, balanced lines, no orphan single word,
  no splitting a protected compound phrase. Risk warning: centred,
  much smaller than captions, muted, exactly 2 lines.

## 7. Rendering

- **HyperFrames** (Apache-2.0, no per-render fee) — HTML/CSS/JS →
  deterministic MP4 via FFmpeg. Preferred over Remotion (licence cost).
- **FFmpeg** — LGPL build as a sidecar. Ship LGPL build + source offer.
  Do NOT enable `--enable-gpl` (x264/x265) or `--enable-nonfree` in the
  shipped build. Platform sidecars: Windows `ffmpeg.exe`,
  macOS arm64 + x86_64 `ffmpeg` binaries (see docs/platforms.md).
- Output: 1080×1920, 30 fps, MP4. SFX mixed into the audio track.
  Beat sync aligns segment/caption/breakout/SFX to the music beat.
- Estimated installer size: ~900 MB–1.2 GB (TTS weights dominate).
  macOS .dmg will be similar; see docs/platforms.md for per-platform notes.

## 8. APIs (Chuyên sâu, BYOK)

- App and API sales are separate. Customer buys an API key from Hiếu
  outside the app (or uses their own), then pastes it in the app.
- After pasting: auto-detect type (see docs/api-detection.md), 4-step
  check (connection → key auth → model list → test request), masked save
  (e.g. `AIza...1234`), persistent on the machine, Change/Delete per API,
  list shows name / masked key / status / Re-check / Change / Delete.
  Duplicate keys blocked ("Key này đã thêm rồi").
- Custom / other API: user names it, pastes key (+ endpoint if needed),
  saved/checked/listed like built-ins.
- **Veo has no pasteable key.** Veo 3.1 GA is Google Cloud only
  (project/service account). Gemini = script + Omni video.
  Do not list Veo as a key type.
- **Claude's role:** writing/analysis brain (marketing scripts, daily
  scripts, titles/descriptions/hashtags, news + uploaded photo/video
  analysis, long-video split analysis, text polish). It does NOT render
  video, draw charts, do voiceover, create Veo/B-roll, or fetch
  real-time prices.
- Music: Pixabay (free, no attribution, commercial use OK, bundle in
  installer). Images: Unsplash / Pexels / Pixabay APIs, downloaded
  first (no hotlinking), royalty-free only, no copyrighted press photos.

## 9. News / red-news filter

- Every "today" news/price/pattern item must have source + link +
  publish time + data-fetch time. No source = do not use.
- News video must cite source name + link + publish time in the video
  and description. No fabricated news, no vague sources.
- Red-news filter: a red event (CPI/Fed/NFP) within 2 hours → red
  warning, do not enter a breakout (switch to wait-for-news format).

## 10. Anti-duplicate (many users, same template)

- Per-user seed: hash(licence key + date + pair) selects different
  script/hook/CTA variants per user; variant code shown in the panel.
- AI rewrites each script from real news/price (Chuyên sâu) instead of
  reusing sample lines; different chart data/time, voice, music and
  chart speed per user.

## 11. Updates

- Check `version.json` on Hiếu's server. Show current vs latest version,
  changelog, Update now / Later. Never delete licence/API keys on update.
  Never update while rendering/playing.
- macOS: updates must preserve code signature / notarization —
  ship updates as a signed .dmg/.app replacement (or Tauri updater
  with signed bundles). See docs/platforms.md.

## 12. Platforms

One Tauri 2 codebase, two targets. Full differences (signing,
Gatekeeper, permissions, storage paths, installer size, build/release,
key per machine) are in [docs/platforms.md](docs/platforms.md).
Summary: Windows `.exe`/`.msi` (NSIS/WiX), macOS `.dmg`/`.app`
(arm64 + x86_64, signed + notarized, or Gatekeeper will block it).
Licence key activation is per machine, 1 key = 1 machine only
(confirmed by Hiếu 2026-11-28); Windows + MacBook needs 2 keys
(or a Team key).

## 13. Out of scope for v1

- Cloud SaaS rendering (Hiếu does not render for customers).
- In-app API credit wallet / usage metering.
- Email/password accounts (key IS the account).
- Valtec / VietTTS voices in the paid app (licence block, see §5).
- Remotion (licence), Wav2Lip (non-commercial), SadTalker (abandoned).
