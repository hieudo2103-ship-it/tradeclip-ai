#!/usr/bin/env python3
"""
tts_bridge.py — Local Vietnamese TTS bridge for TradeClip AI.

CLI + JSON interface used by the Rust (Tauri) backend to synthesise the
voiceover for a video, and to get real per-word timestamps for captions.

Usage (called by src-tauri):
    python3 tts_bridge.py --text "..." --voice "Hải Đăng" --engine vienu \
        --speed 1.0 --out out.wav [--timestamps]
    python3 tts_bridge.py --list-voices
    python3 tts_bridge.py --check

Exit codes:
    0  success
    2  usage / argument error (argparse default)
    3  no usable TTS model is installed  -> {"ok": false, "action": "download_models"}
    4  synthesis failed even though a model was present

================================================================================
ENGINES (commercial-safe only — see SPEC.md §5)
================================================================================

* VieNeu-TTS v3 Turbo (PRIMARY) — Apache-2.0, code + weights.
  - Repo: https://github.com/pnnbao97/VieNeu-TTS
  - 48 kHz, 25 preset voices (Bắc/Trung/Nam), instant voice cloning from a
    3–8 s reference clip, emotion cues [cười] [thở dài] [hắng giọng].
  - CPU path is torch-free: ONNX Runtime, RTF ~0.5 (fp32) / ~0.35 (int8).
  - Python SDK: `pip install vieneu`, then:
        from vieneu import Vieneu
        tts = Vieneu()                       # mode="v3turbo" is the default
        audio = tts.infer(text, voice="Hải Đăng", speed=1.0)
        tts.save(audio, "out.wav")           # float32 @ 48 kHz
    `tts.list_preset_voices()` returns the authoritative voice list at
    runtime; the list in VOICES_VIENEU below is the snapshot from the
    upstream README (2026-11-28) used when no model is installed.
  - v4 is PROPRIETARY (vieneu.io API only) — do NOT promise v4 offline.

* KorvaTTS (SECONDARY) — Apache-2.0, code + weights.
  - Repo: https://github.com/truongntn/KorvaTTS
    (also dogenthq/KorvaTTS; 99M Supertonic-3 re-implementation)
  - 44.1 kHz, 10 voices (5 female / 5 male), Vietnamese-first with
    Vietnamese↔English code-switching (forex terms, brand names).
  - ONNX Runtime only, no GPU needed. Voice cloning is roadmap, not shipped.
  - Python SDK: `pip install korvatts`, then:
        from korvatts import TTS
        tts = TTS(assets_dir="models/korva")  # or KORVATTS_ASSETS_DIR
        wav, _ = tts.synthesize(text, voice="khanh_vy", lang="vi", speed=1.05)
        tts.save_audio(wav, "out.wav")

DO NOT SHIP — licence block (SPEC.md §5, CHECKLIST.md §2):
* Valtec TTS (V-TTS) — CC BY-NC 4.0, non-commercial only. Commercial use
  requires the author's written permission. Never bundle its weights.
* VietTTS — pretrained models CC BY-NC. Same block.
* VietVoice-TTS — test only, inactive upstream.

================================================================================
MODEL LAYOUT (expected on the customer's machine)
================================================================================
Models are NOT in the repo (they are 100s of MB). They are downloaded once
at install / first run — see scripts/download-models.sh|.ps1.

    <app-data>/models/
        vieneu/                  # VieNeu-TTS v3 Turbo weights
            *.onnx               # backbone / codec ONNX graphs
            voices.json          # preset voice definitions (vieneu.voice.presets v1.0)
            tokenizer/           # MOSS-Audio-Tokenizer-Nano + sea-g2p assets
        korva/                   # KorvaTTS assets (KORVATTS_ASSETS_DIR)
            onnx/                # *.onnx graphs
            voice_styles/        # *.json voice styles (10 voices)
        whisper/                 # faster-whisper model, e.g. base / small
            model.bin  (etc.)

The bridge resolves the model root as:  $TRADECLIP_MODEL_DIR, else
<project-root>/models, else ~/.local/share/tradeclip/models
(project root = parent of this file's directory).

If a real model is present the bridge loads it and synthesises for real.
If NO model is present (the expected state until download-models runs)
the bridge FAILS LOUDLY (exit 3, JSON error, action "download_models").
It NEVER produces fake voice audio and calls it real — a silent/tonal
placeholder would be mislabelled as a real voiceover in the exported video.

================================================================================
CAPTION TIMESTAMPS (voice-first, CapCut-style — SPEC.md §2 step 3)
================================================================================
Captions are aligned to the FINISHED audio, never to pre-calculated time:
if faster-whisper is installed, the bridge runs it on the synthesised WAV
(model "base" by default, word_timestamps=True, language="vi") and returns
real per-word timestamps in the JSON output (--timestamps) and/or a
<out>.words.json sidecar. render.py consumes those timestamps.
If faster-whisper is NOT installed, synthesis still succeeds but the JSON
says "timestamps": null with "timestamps_note": "faster-whisper not installed".
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import wave
from pathlib import Path

# ---------------------------------------------------------------------------
# Voice catalogues (snapshot of the upstream READMEs, 2026-11-28).
# These names are PRESETS THAT REQUIRE THE MODEL — listing them does not
# mean they can be synthesised without weights. The authoritative list at
# runtime is tts.list_preset_voices() once the model is installed.
# ---------------------------------------------------------------------------

# VieNeu-TTS v3 Turbo — 25 preset voices (README "Available Voices").
# Editors' picks (10): Adam bựa, Trúc Ly, Thiện Minh, Mai Anh, Hải Đăng
# (default), Thùy Dung, Thiền Tâm Đức, Ngọc Huyền, Quang Sơn, Ngọc Trân.
# Bắc: Minh Đức, Phạm Tuyên, Xuân Vĩnh, Thanh Bình, Ngọc Linh, Đoan Trang,
# Quỳnh Anh, Quốc Tuấn. Trung: Quang Sơn, Ngọc Trân (already picks).
# Nam: Adam, Thái Sơn, Thục Đoan, Minh Triết, Mỹ Duyên, Đức Trí, Kim Thanh.
VOICES_VIENEU = [
    # (name, region, editors_pick)
    ("Hải Đăng", "Bắc", True),        # default voice
    ("Adam bựa", "Nam", True),
    ("Trúc Ly", "Bắc", True),
    ("Thiện Minh", "Bắc", True),
    ("Mai Anh", "Bắc", True),
    ("Thùy Dung", "Nam", True),
    ("Thiền Tâm Đức", "Bắc", True),
    ("Ngọc Huyền", "Bắc", True),
    ("Quang Sơn", "Trung", True),
    ("Ngọc Trân", "Trung", True),
    ("Minh Đức", "Bắc", False),
    ("Phạm Tuyên", "Bắc", False),
    ("Xuân Vĩnh", "Bắc", False),
    ("Thanh Bình", "Bắc", False),
    ("Ngọc Linh", "Bắc", False),
    ("Đoan Trang", "Bắc", False),
    ("Quỳnh Anh", "Bắc", False),
    ("Quốc Tuấn", "Bắc", False),
    ("Adam", "Nam", False),
    ("Thái Sơn", "Nam", False),
    ("Thục Đoan", "Nam", False),
    ("Minh Triết", "Nam", False),
    ("Mỹ Duyên", "Nam", False),
    ("Đức Trí", "Nam", False),
    ("Kim Thanh", "Nam", False),
]

# KorvaTTS — 10 bundled voices, 5 female / 5 male (README "Voices").
VOICES_KORVA = [
    # (voice_id, display_name, gender)
    ("bao_kim", "Bảo Kim", "female"),
    ("khanh_vy", "Khánh Vy", "female"),
    ("ngoc_huyen", "Ngọc Huyền", "female"),
    ("phuong_linh", "Phương Linh", "female"),
    ("quynh_nhu", "Quỳnh Như", "female"),
    ("gia_bao", "Gia Bảo", "male"),
    ("hoang_nam", "Hoàng Nam", "male"),
    ("huu_dat", "Hữu Đạt", "male"),
    ("quang_huy", "Quang Huy", "male"),
    ("thanh_phong", "Thanh Phong", "male"),
]

DEFAULT_VOICE = {"vienu": "Hải Đăng", "korva": "khanh_vy"}

ENGINE_INFO = {
    "vienu": {
        "name": "VieNeu-TTS v3 Turbo",
        "licence": "Apache-2.0",
        "sample_rate": 48000,
        "repo": "https://github.com/pnnbao97/VieNeu-TTS",
        "role": "primary",
    },
    "korva": {
        "name": "KorvaTTS",
        "licence": "Apache-2.0",
        "sample_rate": 44100,
        "repo": "https://github.com/truongntn/KorvaTTS",
        "role": "secondary",
    },
}

PROJECT_ROOT = Path(__file__).resolve().parent.parent


def model_root() -> Path:
    """Resolve where models live (env override first)."""
    env = os.environ.get("TRADECLIP_MODEL_DIR")
    if env:
        return Path(env).expanduser()
    local = PROJECT_ROOT / "models"
    if local.exists():
        return local
    return Path.home() / ".local" / "share" / "tradeclip" / "models"


def _has_onnx_files(directory: Path) -> bool:
    return directory.is_dir() and any(directory.rglob("*.onnx"))


def detect_model(engine: str, root: Path | None = None) -> dict:
    """Check whether a real model for `engine` is present on disk.

    VieNeu: models/vieneu/ must contain ONNX weights (backbone/codec).
    Korva:  models/korva/ must contain onnx/ AND voice_styles/.
    """
    root = root or model_root()
    if engine == "vienu":
        d = root / "vieneu"
        present = _has_onnx_files(d)
        return {
            "engine": engine,
            "present": present,
            "path": str(d),
            "detail": ("ONNX weights found" if present
                       else "no *.onnx under models/vieneu/"),
        }
    if engine == "korva":
        d = root / "korva"
        present = (d / "onnx").is_dir() and _has_onnx_files(d / "onnx") \
            and (d / "voice_styles").is_dir() \
            and any((d / "voice_styles").glob("*.json"))
        return {
            "engine": engine,
            "present": present,
            "path": str(d),
            "detail": ("onnx/ + voice_styles/ found" if present
                       else "need models/korva/onnx/*.onnx + voice_styles/*.json"),
        }
    raise ValueError(f"unknown engine: {engine!r}")


def whisper_available() -> bool:
    try:
        import faster_whisper  # noqa: F401
        return True
    except ImportError:
        return False


def onnxruntime_available() -> bool:
    try:
        import onnxruntime  # noqa: F401
        return True
    except ImportError:
        return False


def check_status() -> dict:
    """Full availability report for --check (JSON, always exit 0)."""
    root = model_root()
    return {
        "ok": True,
        "python": sys.version.split()[0],
        "model_root": str(root),
        "model_root_exists": root.exists(),
        "onnxruntime": onnxruntime_available(),
        "faster_whisper": whisper_available(),
        "engines": {
            "vienu": {**detect_model("vienu", root),
                      **ENGINE_INFO["vienu"],
                      "voices": len(VOICES_VIENEU)},
            "korva": {**detect_model("korva", root),
                      **ENGINE_INFO["korva"],
                      "voices": len(VOICES_KORVA)},
        },
        "blocked_engines_not_shipped": ["valtec", "viettts"],
        "blocked_reason": "CC BY-NC 4.0 — non-commercial only",
        "action_if_no_model": (
            "Run scripts/download-models.sh (or .ps1 on Windows) to fetch "
            "VieNeu v3 Turbo + KorvaTTS weights, then re-run --check."
        ),
    }


def list_voices() -> dict:
    """Preset voice catalogues. Voices are presets requiring models."""
    return {
        "ok": True,
        "note": ("Preset voices — they REQUIRE the downloaded model weights. "
                 "Listing a voice does not mean it can be synthesised yet; "
                 "run --check to see if models are installed."),
        "vienu": {
            "engine": ENGINE_INFO["vienu"]["name"],
            "licence": "Apache-2.0",
            "sample_rate": 48000,
            "default": DEFAULT_VOICE["vienu"],
            "count": len(VOICES_VIENEU),
            "voices": [
                {"name": n, "region": r, "editors_pick": p}
                for n, r, p in VOICES_VIENEU
            ],
        },
        "korva": {
            "engine": ENGINE_INFO["korva"]["name"],
            "licence": "Apache-2.0",
            "sample_rate": 44100,
            "default": DEFAULT_VOICE["korva"],
            "count": len(VOICES_KORVA),
            "voices": [
                {"id": i, "name": n, "gender": g}
                for i, n, g in VOICES_KORVA
            ],
        },
    }


def _validate_voice(engine: str, voice: str) -> None:
    names = [v[0] for v in VOICES_VIENEU] if engine == "vienu" \
        else [v[0] for v in VOICES_KORVA]
    if voice not in names:
        raise ValueError(
            f"unknown voice {voice!r} for engine {engine!r}; "
            f"run --list-voices for the {len(names)} preset voices")


def _wav_duration_seconds(path: Path) -> float:
    with wave.open(str(path), "rb") as w:
        return w.getnframes() / w.getframerate()


def synthesise_vieneu(text: str, voice: str, speed: float, out: Path) -> dict:
    """Real synthesis via the `vieneu` SDK (ONNX/CPU, torch-free).

    Requires: `pip install vieneu` AND v3 Turbo weights under models/vieneu/
    (the SDK fetches weights into its HF cache on first use; the download
    script pre-seeds them there / under models/vieneu/).
    """
    from vieneu import Vieneu  # ImportError -> surfaced as exit 4

    tts = Vieneu()  # mode="v3turbo" default; backend onnx on CPU
    audio = tts.infer(text, voice=voice, speed=speed)
    tts.save(audio, str(out))
    return {"sample_rate": 48000, "duration_s": _wav_duration_seconds(out)}


def synthesise_korva(text: str, voice: str, speed: float, out: Path) -> dict:
    """Real synthesis via the `korvatts` SDK (ONNX Runtime, 44.1 kHz)."""
    from korvatts import TTS  # ImportError -> surfaced as exit 4

    assets = model_root() / "korva"
    tts = TTS(assets_dir=str(assets))
    wav, _duration = tts.synthesize(text, voice=voice, lang="vi", speed=speed)
    tts.save_audio(wav, str(out))
    return {"sample_rate": 44100, "duration_s": _wav_duration_seconds(out)}


def word_timestamps(wav_path: Path, model_size: str = "base") -> list[dict]:
    """Real per-word timestamps from the FINISHED audio (faster-whisper).

    This is the voice-first caption source: render.py aligns captions to
    these timestamps, never to pre-calculated time. Requires the
    faster-whisper model (scripts/download-models.sh fetches it).
    """
    from faster_whisper import WhisperModel

    model = WhisperModel(model_size, device="cpu", compute_type="int8")
    segments, _info = model.transcribe(
        str(wav_path), language="vi", word_timestamps=True)
    words: list[dict] = []
    for seg in segments:
        for w in (seg.words or []):
            words.append({"word": w.word.strip(),
                          "start": round(w.start, 3),
                          "end": round(w.end, 3)})
    return words


def emit(obj: dict) -> None:
    print(json.dumps(obj, ensure_ascii=False, indent=2))


def fail_no_model(engine: str, root: Path) -> "SystemExit":
    emit({
        "ok": False,
        "error": (
            f"No {ENGINE_INFO[engine]['name']} model installed "
            f"(checked {root / engine}); cannot synthesise real voice audio."
        ),
        "action": "download_models",
        "how": ("bash scripts/download-models.sh   # Windows: "
                "powershell scripts/download-models.ps1"),
        "model_root": str(root),
        "note": ("The bridge refuses to output fake voice audio. "
                 "Install the weights first, then re-run."),
    })
    return SystemExit(3)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="TradeClip AI local Vietnamese TTS bridge (VieNeu / Korva).")
    ap.add_argument("--text", help="Vietnamese text to synthesise")
    ap.add_argument("--voice", help="Preset voice name (see --list-voices)")
    ap.add_argument("--engine", choices=["vienu", "korva"], default="vienu",
                    help="TTS engine (default: vienu)")
    ap.add_argument("--speed", type=float, default=1.0,
                    help="Speaking speed 0.5–2.0 (default 1.0)")
    ap.add_argument("--out", help="Output WAV path")
    ap.add_argument("--timestamps", action="store_true",
                    help="Also run faster-whisper on the finished audio and "
                         "output real per-word timestamps")
    ap.add_argument("--whisper-model", default="base",
                    help="faster-whisper model size for --timestamps (default base)")
    ap.add_argument("--list-voices", action="store_true",
                    help="Print the preset voice catalogues and exit")
    ap.add_argument("--check", action="store_true",
                    help="Report engine/model/whisper availability as JSON and exit")
    ap.add_argument("--model-dir", help="Override the models root directory")
    args = ap.parse_args(argv)

    if args.list_voices:
        emit(list_voices())
        return 0
    if args.check:
        emit(check_status())
        return 0

    if not args.text or not args.out:
        ap.error("--text and --out are required for synthesis")
    if not 0.5 <= args.speed <= 2.0:
        ap.error("--speed must be between 0.5 and 2.0")

    engine = args.engine
    voice = args.voice or DEFAULT_VOICE[engine]
    try:
        _validate_voice(engine, voice)
    except ValueError as e:
        emit({"ok": False, "error": str(e), "action": "list_voices"})
        return 2

    root = Path(args.model_dir).expanduser() if args.model_dir else model_root()
    model = detect_model(engine, root)
    if not model["present"]:
        raise fail_no_model(engine, root)

    out = Path(args.out).expanduser()
    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        if engine == "vienu":
            info = synthesise_vieneu(args.text, voice, args.speed, out)
        else:
            info = synthesise_korva(args.text, voice, args.speed, out)
    except ImportError as e:
        emit({"ok": False,
              "error": f"TTS SDK not installed: {e}",
              "action": "install_sdk",
              "how": "pip install -r python/requirements.txt"})
        return 4
    except Exception as e:  # model load / inference failure
        emit({"ok": False, "error": f"synthesis failed: {e}",
              "action": "check_model"})
        return 4

    result: dict = {
        "ok": True,
        "engine": ENGINE_INFO[engine]["name"],
        "voice": voice,
        "speed": args.speed,
        "out": str(out),
        # Aliases the Rust backend expects (tts_synthesize reads
        # audio_path + duration_ms). Contract fix 2026-11-28.
        "audio_path": str(out),
        "sample_rate": info["sample_rate"],
        "duration_s": round(info["duration_s"], 3),
        "duration_ms": int(round(info["duration_s"] * 1000)),
        "timestamps": None,
    }
    if args.timestamps:
        if whisper_available():
            try:
                words = word_timestamps(out, args.whisper_model)
                result["timestamps"] = words
                sidecar = out.with_suffix(".words.json")
                sidecar.write_text(json.dumps(
                    {"words": words}, ensure_ascii=False, indent=2),
                    encoding="utf-8")
                result["timestamps_file"] = str(sidecar)
            except Exception as e:
                result["timestamps"] = None
                result["timestamps_note"] = f"faster-whisper failed: {e}"
        else:
            result["timestamps_note"] = (
                "faster-whisper not installed — captions cannot be aligned "
                "to real word timing. Install it (python/requirements.txt) "
                "and download its model (scripts/download-models.sh).")
    emit(result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
