# Platforms — Windows only (Tauri 2) — macOS đã bỏ 2026-11-28, phần dưới chỉ còn để tham khảo

> **Quyết định 2026-11-28 21:09: CHỈ WINDOWS.** Bỏ macOS — app thật chỉ làm cho Windows (.exe/.msi, x64). Không build .dmg/.app, không ký/notarize Apple, không cần tài khoản Apple Developer. Quyết định này thay thế mục Windows + MacBook trước đó.

> One codebase, two targets. Direction is unchanged: Hybrid Local-first.
> The core runs offline on the customer's machine on both platforms.

## 1. Targets

| | Windows | macOS |
|---|---|---|
| Installer | `.exe` (NSIS) / `.msi` (WiX) | `.dmg` / `.app` |
| Architectures | x64 (x86_64). ARM64 Windows is out of scope for v1. | **Apple Silicon arm64 + Intel x86_64** (two builds, or universal binary — decide at build time; two separate `.dmg` files is simpler for v1) |
| WebView | WebView2 (Edge Chromium, bundled/evergreen) | WKWebView (system) |
| Build machine | Windows PC, or CI Windows runner | Mac (Apple Silicon recommended), or CI macOS runner. **You cannot build a signed macOS app on Windows.** |
| Release command | `npm run tauri build -- --target x86_64-pc-windows-msvc` | `npm run tauri build -- --target aarch64-apple-darwin` and `… x86_64-apple-darwin` |

## 2. Code signing & Gatekeeper (the big macOS difference)

- **Windows:** code-sign the installer with a code-signing certificate
  (EV or OV). Unsigned = SmartScreen warning ("Windows protected your PC").
  Signing is strongly recommended but the app can still be installed
  by clicking through the warning.
- **macOS:** signing is effectively **mandatory**, not optional.
  - The `.app` must be **code-signed** with an Apple Developer ID
    certificate, then **notarized** by Apple (`notarytool`), then stapled.
  - An unsigned / unnotarized app is blocked by **Gatekeeper** on a normal
    Mac: "cannot be opened because the developer cannot be verified"
    / "app is damaged". Users can bypass it via right-click → Open, but
    that is a terrible first-run experience and many customers will give up.
  - Cost: Apple Developer Program, paid yearly (account in Hiếu's name).
    Keep the signing identity and notarization credentials (app-specific
    password / API key) in CI secrets — never in this repo.
  - Tauri 2 supports signing/notarization via `tauri.conf.json`
    (`bundle.macOS.signingIdentity`, `notarize` config) or the
    `tauri-action` GitHub Action. Configure before the first macOS release.
  - Updates must preserve the signature: ship updates as a signed
    `.dmg`/`.app` replacement (or Tauri updater with signed bundles).
    An unsigned update will be rejected by Gatekeeper.

## 3. Permissions

| Permission | Windows | macOS |
|---|---|---|
| Microphone (voice-clone recording, 3–8 s sample) | Prompted by the app at first use; no OS-level gate in most cases | **OS prompt, mandatory.** Add `NSMicrophoneUsageDescription` to `Info.plist` with a Vietnamese explanation, e.g. "App cần micro để ghi mẫu giọng 3–8 giây cho tính năng nhân bản giọng." If the user denies it, voice clone must degrade gracefully (preset voices only). |
| Files / folders (upload music, photos/videos; export folder) | File picker, no special permission | File picker via the system dialog (no extra entitlement for user-chosen files). **Do not** request full-disk access. Exported videos go to a user-chosen folder (default: `~/Movies/TradeClip` or Downloads — decide in v1). |
| Network (licence check, price/news, BYOK APIs) | Windows Firewall prompt on first network use | macOS may prompt for incoming connections only if the app opens a local server port — avoid that; the app only makes outbound HTTPS calls, which need no prompt. Add `NSAppTransportSecurity` defaults (HTTPS only). |

## 4. Where keys, API keys and data are stored

Secrets (licence key, API keys) must go to the OS credential store,
not plain text. App data (settings, templates, cached chart data) goes
to the OS app-data folder.

| | Windows | macOS |
|---|---|---|
| App data | `%APPDATA%\TradeClip\` (e.g. `C:\Users\<name>\AppData\Roaming\TradeClip\`) | `~/Library/Application Support/com.tradeclip.app/` |
| Local cache (models, temp renders) | `%LOCALAPPDATA%\TradeClip\` | `~/Library/Caches/com.tradeclip.app/` |
| Secrets (licence + API keys) | Windows Credential Manager (via `keyring` crate) | macOS **Keychain** (via `keyring` crate) — items survive app updates, are per-user, and are the correct place for secrets on macOS |
| Exported videos (default) | `Documents\TradeClip\` or user-chosen folder | `~/Movies/TradeClip/` or user-chosen folder |
| Logs | `%LOCALAPPDATA%\TradeClip\logs\` | `~/Library/Logs/TradeClip/` |

Rules: never write secrets to plain-text files; never put a licence or
API key in a log file; the app must survive an update without losing
the licence or the saved API keys (both platforms).

## 5. Installer size

- The installer is dominated by TTS weights (VieNeu ~330–750 MB),
  not by the app itself. Estimated total: **~900 MB–1.2 GB** per platform.
- Windows `.exe`/`.msi` and macOS `.dmg` will be roughly the same size.
  macOS: the `.dmg` contains the `.app` plus the same model files.
- macOS sidecars: FFmpeg needs **two binaries** (arm64 + x86_64) or a
  universal binary; the Tauri bundler must pick the right one per target.
  The same applies to any ONNX/TTS native sidecar.
- Consider: download TTS models on first run instead of bundling them,
  to shrink the installer. Trade-off: first-run download needs internet
  and takes time. Decide before release (see CHECKLIST.md §2).

## 6. Build / release for two platforms

- **Do not build macOS releases on Windows** (signing/notarization
  need a Mac and Apple credentials). Use CI with two runners:
  `windows-latest` and `macos-latest` (or `macos-14` for arm64).
- Release flow (v1): tag `vX.Y.Z` → CI builds Windows `.exe`/`.msi`
  and macOS arm64 + x86_64 `.dmg` → sign + notarize the macOS builds →
  upload all artefacts to the release page / Hiếu's download server →
  update `version.json` (used by the in-app update check).
- Version numbers are shared across platforms (one version, e.g. v1.3.0,
  for both Windows and macOS). The update check must offer the correct
  artefact for the user's OS/architecture.
- Test every release on a **clean** machine of each platform:
  clean Windows 10/11 PC and clean Mac (arm64 + Intel if possible).
  Check: install, Gatekeeper/SmartScreen behaviour, first launch,
  key activation, a full video render, export.

## 7. Licence key: shared or per machine?

- **The key string is the same on both platforms.** A customer buys
  one key; it works on Windows and on macOS.
- **Activation is per machine (Hardware ID), not per user.**
  Package machine quota: Trial 7 days = 1, Pro 1 month = 1,
  Pro 1 year = 1, Team = 3.
- **1 key = 1 machine only (confirmed by Hiếu 2026-11-28).** A customer
  who wants the app on both a Windows PC and a MacBook needs 2 separate
  keys (or a Team key, which allows 3 machines). This is the v1 rule.
- Transfers: 1–2 per year, old machine deactivated first
  (admin panel or in-app "deactivate this machine").
- Hardware ID must be stable across app updates and OS minor updates,
  and must be computed the same way on Windows and macOS
  (e.g. hash of machine identifiers available on both platforms —
  implement once in Rust, test on both).
- The licence server is the source of truth for: key validity, package,
  expiry, activated machines, videos used/remaining.
