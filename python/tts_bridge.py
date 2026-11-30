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
Models are NOT in the repo (they are 100s of MB) and are NOT bundled in
the installer (all models together would be ~785 MiB). They are downloaded
once by the app's first-run setup — see python/setup_manifest.json
(verified file names + sizes, 2026-11-29) and src-tauri/src/setup.rs.
The setup downloads VieNeu int8 + codec first (~244 MiB); Korva (~381 MiB)
and faster-whisper base (~141 MiB) are downloaded on demand.

    <app-data>/models/   (or $TRADECLIP_MODEL_DIR)
        vieneu/
            onnx_int8/           # VieNeu v3 Turbo int8 graphs (DEFAULT)
                vieneu_prefill.onnx, vieneu_decode_step.onnx,
                vieneu_acoustic_cached.onnx, vieneu_backbone_shared.data,
                vieneu_v3_heads.npz, config.json, tokenizer.json
            onnx_update/         # same files, fp32 (fallback if int8
                                 # sounds distorted on a CPU without VNNI)
        hf-cache/                # Hugging Face cache (HF_HOME) — the MOSS
                                 # audio-tokenizer codec lives here, because
                                 # the vieneu SDK (3.8.5) has no codec_dir
                                 # parameter and only finds the codec through
                                 # hf_hub_download. The setup pre-seeds it.
        korva/                   # KorvaTTS assets (KORVATTS_ASSETS_DIR)
            onnx/                # *.onnx graphs + tts.json
            voice_styles/        # *.json voice styles (10 voices)
        whisper/base/            # faster-whisper model "base"
            model.bin, config.json, tokenizer.json, vocabulary.txt

The bridge resolves the model root as:  $TRADECLIP_MODEL_DIR, else
<project-root>/models, else ~/.local/share/tradeclip/models
(project root = parent of this file's directory). The Rust backend passes
TRADECLIP_MODEL_DIR=<app-data>/models and HF_HOME=<app-data>/models/hf-cache
when it spawns this bridge, and sets HF_HUB_OFFLINE=1 so a missing codec
fails loudly instead of hanging on a network fetch mid-synthesis.

Precision: the bridge defaults to int8 (what the setup downloads).
Pass --precision fp32 to use the fp32 graphs instead (needs the
onnx_update/ directory; ~453 MiB download).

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


# VieNeu v3 Turbo ONNX graph files (verified 2026-11-29 against the HF
# repo pnnbao-ump/VieNeu-TTS-v3-Turbo; the SDK fetches exactly these from
# <repo>/<onnx_subfolder> — "onnx_int8" for int8, "onnx_update" for fp32).
VIENEU_GRAPH_FILES = [
    "vieneu_prefill.onnx", "vieneu_decode_step.onnx",
    "vieneu_acoustic_cached.onnx", "vieneu_backbone_shared.data",
    "vieneu_v3_heads.npz", "config.json", "tokenizer.json",
]

# MOSS audio-tokenizer codec files (repo
# OpenMOSS-Team/MOSS-Audio-Tokenizer-Nano-ONNX). The vieneu SDK has no
# codec_dir parameter, so these live in the HF cache (HF_HOME) and are
# pre-seeded there by the first-run setup.
VIENEU_CODEC_FILES = [
    "moss_audio_tokenizer_decode_full.onnx",
    "moss_audio_tokenizer_decode_shared.data",
    "moss_audio_tokenizer_decode_step.onnx",
    "codec_browser_onnx_meta.json",
    "moss_audio_tokenizer_encode.onnx",
    "moss_audio_tokenizer_encode.data",
]

# faster-whisper "base" files (repo Systran/faster-whisper-base).
WHISPER_BASE_FILES = ["model.bin", "config.json", "tokenizer.json",
                      "vocabulary.txt"]


def _missing_files(directory: Path, names: list[str]) -> list[str]:
    return [n for n in names if not (directory / n).is_file()]


def _find_codec_dir(root: Path) -> Path | None:
    """Locate the pre-seeded MOSS codec in the HF cache under root.

    The setup runs hf_hub_download with HF_HOME=<root>/hf-cache, so the
    files land in hf-cache/models--OpenMOSS-Team--MOSS-Audio-Tokenizer-
    Nano-ONNX/snapshots/<rev>/. Return that directory when all 6 codec
    files are present, else None.
    """
    cache = root / "hf-cache"
    if not cache.is_dir():
        return None
    for cand in cache.rglob("moss_audio_tokenizer_decode_full.onnx"):
        d = cand.parent
        if not _missing_files(d, VIENEU_CODEC_FILES):
            return d
    return None


def _has_onnx_files(directory: Path) -> bool:
    return directory.is_dir() and any(directory.rglob("*.onnx"))


def detect_model(engine: str, root: Path | None = None) -> dict:
    """Check whether a real model for `engine` is present on disk.

    VieNeu: models/vieneu/onnx_int8/ (int8, default) or onnx_update/
    (fp32) must contain all 7 graph files. The codec is reported
    separately — synthesis without it fails inside the SDK.
    Korva:  models/korva/ must contain onnx/ AND voice_styles/.
    """
    root = root or model_root()
    if engine == "vienu":
        d = root / "vieneu"
        present = False
        precision = None
        missing: list[str] = []
        for prec, sub in (("int8", "onnx_int8"), ("fp32", "onnx_update")):
            subdir = d / sub
            miss = _missing_files(subdir, VIENEU_GRAPH_FILES)
            if not miss:
                present = True
                precision = prec
                break
            if precision is None:
                missing = miss
        codec_dir = _find_codec_dir(root)
        return {
            "engine": engine,
            "present": present,
            "precision": precision,
            "path": str(d),
            "detail": ("ONNX graphs found (precision {})".format(precision)
                       if present else
                       "missing in models/vieneu/onnx_int8/: " +
                       ", ".join(missing)),
            "codec_present": codec_dir is not None,
            "codec_path": str(codec_dir) if codec_dir else None,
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


def detect_whisper(root: Path | None = None) -> dict:
    """Check whether the faster-whisper 'base' model is downloaded."""
    root = root or model_root()
    d = root / "whisper" / "base"
    missing = _missing_files(d, WHISPER_BASE_FILES)
    return {
        "present": not missing,
        "path": str(d),
        "detail": ("model.bin + config/tokenizer/vocabulary found" if not missing
                   else "missing: " + ", ".join(missing)),
    }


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
        "whisper_model": detect_whisper(root),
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
            "Open the app's first-run setup (it downloads the Python "
            "runtime, packages and models automatically), or run "
            "scripts/download-models.sh (Windows: .ps1) manually."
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


def synthesise_vieneu(text: str, voice: str, speed: float, out: Path,
                      precision: str = "int8",
                      onnx_dir: Path | None = None) -> dict:
    """Real synthesis via the `vieneu` SDK (ONNX/CPU, torch-free).

    Requires: `pip install vieneu` AND v3 Turbo weights under
    models/vieneu/onnx_int8/ (int8, default) or onnx_update/ (fp32).
    The SDK is pointed at the LOCAL graphs with onnx_dir= so it never
    re-downloads them; the MOSS codec is found through the HF cache
    (HF_HOME, pre-seeded by the first-run setup) because vieneu 3.8.5
    exposes no codec_dir parameter. backend="onnx" + device="cpu" force
    the torch-free CPU engine even when torch happens to be installed.
    """
    from vieneu import Vieneu  # ImportError -> surfaced as exit 4

    tts = Vieneu(precision=precision, onnx_dir=str(onnx_dir) if onnx_dir else None,
                 backend="onnx", device="cpu")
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


def word_timestamps(wav_path: Path, model_size: str = "base",
                    model_dir: Path | None = None) -> list[dict]:
    """Real per-word timestamps from the FINISHED audio (faster-whisper).

    This is the voice-first caption source: render.py aligns captions to
    these timestamps, never to pre-calculated time. If model_dir points
    at a downloaded model (models/whisper/base), it is used directly —
    no Hugging Face download at render time.
    """
    from faster_whisper import WhisperModel

    if model_dir is not None and (model_dir / "model.bin").is_file():
        model = WhisperModel(str(model_dir), device="cpu", compute_type="int8")
    else:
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
    ap.add_argument("--precision", choices=["int8", "fp32"], default="int8",
                    help="VieNeu ONNX precision: int8 (default, what the "
                         "first-run setup downloads; needs VNNI) or fp32 "
                         "(needs models/vieneu/onnx_update/)")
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
    if engine == "vienu" and not model.get("codec_present"):
        emit({
            "ok": False,
            "error": ("VieNeu graphs found but the MOSS codec is missing "
                      "from the HF cache — run the first-run setup (or "
                      "scripts/download-models) to pre-seed it."),
            "action": "download_models",
            "model_root": str(root),
        })
        return 3

    out = Path(args.out).expanduser()
    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        if engine == "vienu":
            precision = args.precision
            sub = "onnx_int8" if precision == "int8" else "onnx_update"
            onnx_dir = root / "vieneu" / sub
            if _missing_files(onnx_dir, VIENEU_GRAPH_FILES):
                emit({"ok": False,
                      "error": (f"No VieNeu {precision} graphs under "
                                f"{onnx_dir} — run the first-run setup."),
                      "action": "download_models"})
                return 3
            info = synthesise_vieneu(args.text, voice, args.speed, out,
                                     precision=precision, onnx_dir=onnx_dir)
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
                whisper_dir = root / "whisper" / args.whisper_model
                words = word_timestamps(
                    out, args.whisper_model,
                    model_dir=whisper_dir if (whisper_dir / "model.bin").is_file() else None)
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
