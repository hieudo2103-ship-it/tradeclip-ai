# scripts/ — packaging / model-download scripts

## Python bridge + render path (implemented 2026-11-28)

The Python side of the app lives in `../python/` and is called by the Rust
backend (src-tauri) as a subprocess with JSON on stdout:

| File | Purpose |
|---|---|
| `python/tts_bridge.py` | Local Vietnamese TTS: VieNeu v3 Turbo (primary) / KorvaTTS (secondary). `--check`, `--list-voices`, synthesis + optional faster-whisper per-word timestamps. **Exits 3 with `{"action": "download_models"}` when no model is installed — it never fakes voice audio.** |
| `python/render.py` | Real render: Pillow frames (TradingView-style chart) + FFmpeg → 1080×1920 MP4, SFX mixed into the export audio. `--smoke-test` renders a real 15 s sample. |
| `python/sfx.py` | Synthesises the 3 hidden SFX (swipe / money-down / ting-ting) as WAV with numpy; `mix_sfx()` overlays them into the export audio. No SFX UI anywhere. |
| `python/chart_data.py` | H1 candles: real if `PRICE_API_URL` is set, else deterministic simulated candles (flagged `simulated=true`). Provider choice is still TODO — needs Hiếu's decision. |
| `python/requirements.txt` | faster-whisper, onnxruntime, numpy, soundfile, requests, Pillow. **torch is NOT required** (ONNX path). |

### Run the checks

```bash
# 1. What is installed? (engines / models / faster-whisper)
python3 python/tts_bridge.py --check

# 2. Preset voices (25 VieNeu + 10 Korva — presets that REQUIRE models)
python3 python/tts_bridge.py --list-voices

# 3. Render a real 15 s sample video and verify it with ffprobe
python3 python/render.py --smoke-test
# -> out/smoke-test.mp4 (local test artefact, NOT committed)

# 4. Render a real project (voiceover optional; silent if omitted)
python3 python/render.py --project project.json --audio voice.wav --out out.mp4

# 5. Synthesise / mix the hidden SFX
python3 python/sfx.py --out-dir python/sfx
python3 python/sfx.py --mix voice.wav --events '[{"time":1.0,"kind":"swipe"}]' --out mixed.wav
```

### Download models (large — run once, at install / first run)

```bash
bash scripts/download-models.sh --dry-run   # print URLs + sizes, download nothing
bash scripts/download-models.sh             # actually download (~600 MB–1 GB total)
# Windows:
powershell -ExecutionPolicy Bypass -File scripts\download-models.ps1 -DryRun
powershell -ExecutionPolicy Bypass -File scripts\download-models.ps1
```

What it fetches: VieNeu-TTS v3 Turbo weights (~330–750 MB, Apache-2.0),
KorvaTTS weights + 10 voice styles (~100–200 MB, Apache-2.0),
faster-whisper `base` model (~145 MB), FFmpeg LGPL sidecar
(Windows `ffmpeg.exe`, macOS arm64 + x86_64 — per-architecture binaries).
**Checksums are TODO placeholders** — fill them from the upstream
release / Hugging Face file page before a release build; do not invent them.
**Never download Valtec / VietTTS here** — CC BY-NC, commercial block.

After downloading, re-run `python3 python/tts_bridge.py --check` — both
engines should report `"present": true`, and synthesis will work for real.

## Packaging / release scripts (still TODO, see CHECKLIST.md)

- `download-ffmpeg.sh` / `download-ffmpeg.ps1` — merged into
  `download-models.sh` / `.ps1` (`--ffmpeg-only`); extraction of the
  macOS/Linux archives is still manual (see the script's TODO).
- `build-all.sh` — build Windows (.exe/.msi) + macOS (.dmg, arm64 + x86_64)
  in CI. macOS builds need a Mac + Apple Developer signing/notarization
  (see docs/platforms.md §2, §6). Do NOT attempt macOS signing on Windows.
- `release.sh` — tag, build all targets, sign + notarize macOS,
  upload artefacts, update `version.json` for the in-app update check.

Do NOT download large models in the skeleton step (per Hiếu's instruction)
— the download scripts exist so the installer / first-run flow can call
them; they are not run by cloning the repo.
