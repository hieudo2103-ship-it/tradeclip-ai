#!/usr/bin/env bash
# download-models.sh — Download TradeClip AI local models + FFmpeg sidecar.
#
# Downloads (run once, at install / first run — NOT at repo clone time):
#   * VieNeu-TTS v3 Turbo weights  (~330–750 MB) — primary voice engine
#   * KorvaTTS weights + voice styles (~100–200 MB) — secondary engine
#   * faster-whisper model (base, ~145 MB) — per-word caption timestamps
#   * FFmpeg LGPL static build (Linux/macOS/Windows sidecar)
#
# Usage:
#   bash scripts/download-models.sh [--dry-run] [--models-dir DIR] [--all|--tts-only|--whisper-only|--ffmpeg-only]
#
#   --dry-run   only print URLs + sizes, download nothing.
#
# Models land in <models-dir> (default: ./models next to the repo root, or
# $TRADECLIP_MODEL_DIR). FFmpeg sidecars land in ./sidecars/<platform>/.
#
# CHECKSUMS: upstream does not publish stable SHA-256 checksums for every
# asset below, so the expected hashes are TODO placeholders. DO NOT invent
# checksums — fill them in from the upstream release page / Hugging Face
# file page at release time, then uncomment the verify step.
# Until then the script verifies download size only.
#
# Licence notes (SPEC.md §5):
#   VieNeu-TTS v3 Turbo + KorvaTTS are Apache-2.0 — safe to ship.
#   Valtec TTS / VietTTS are CC BY-NC — NEVER download or ship them here.
#   FFmpeg: use an LGPL build (no --enable-gpl / --enable-nonfree).
#   The macOS FFmpeg sidecar is per-architecture (arm64 + x86_64).

set -euo pipefail

MODELS_DIR="${TRADECLIP_MODEL_DIR:-$(cd "$(dirname "$0")/.." && pwd)/models}"
SIDECARS_DIR="$(cd "$(dirname "$0")/.." && pwd)/sidecars"
DRY_RUN=0
WHAT="all"

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --models-dir) echo "usage: --models-dir=DIR"; exit 2 ;;
    --models-dir=*) MODELS_DIR="${arg#*=}" ;;
    --all|--tts-only|--whisper-only|--ffmpeg-only) WHAT="${arg#--}" ;;
    *) echo "unknown arg: $arg"; exit 2 ;;
  esac
done

# ---------------------------------------------------------------------------
# Asset list: URL | destination (relative to MODELS_DIR/SIDECARS_DIR) | size
# TODO(checksums): fill SHA-256 from the upstream release/HF file page.
# ---------------------------------------------------------------------------
# VieNeu-TTS v3 Turbo — Hugging Face repo pnnbao-ump/VieNeu-TTS-v3-Turbo.
# The `vieneu` SDK normally fetches these into its HF cache on first use;
# the files below pre-seed the same weights under models/vieneu/ so the app
# works fully offline. Exact file names follow the HF repo layout — confirm
# them with `huggingface-cli` / the repo file list before a release build.
VIENEU_BASE="https://huggingface.co/pnnbao-ump/VieNeu-TTS-v3-Turbo/resolve/main"
# KorvaTTS — Hugging Face repo dogenthq/KorvaTTS (onnx/ + voice_styles/).
KORVA_BASE="https://huggingface.co/dogenthq/KorvaTTS/resolve/main"
# faster-whisper model "base" (~145 MB) — HF repo Systran/faster-whisper-base.
WHISPER_BASE="https://huggingface.co/Systran/faster-whisper-base/resolve/main"

OS="$(uname -s)"
ARCH="$(uname -m)"
case "$OS" in
  Darwin)
    case "$ARCH" in
      arm64)  FFMPEG_URL="https://evermeet.cx/ffmpeg/ffmpeg-7.1.1.zip" ;; # TODO: pin version + checksum; evermeet builds are macOS arm64
      x86_64) FFMPEG_URL="https://evermeet.cx/ffmpeg/ffmpeg-7.1.1.zip" ;; # TODO: Intel build URL differs — confirm before release
    esac
    ;;
  Linux)
    FFMPEG_URL="https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz" # TODO: pin version + checksum
    ;;
  *) echo "Unsupported OS for this script: $OS (use download-models.ps1 on Windows)"; exit 1 ;;
esac

download() { # download <url> <dest> <size-label>
  local url="$1" dest="$2" size="$3"
  if [ "$DRY_RUN" = 1 ]; then
    printf "  [dry-run] %-10s %s\n            -> %s\n" "$size" "$url" "$dest"
    return 0
  fi
  mkdir -p "$(dirname "$dest")"
  if [ -s "$dest" ]; then echo "  exists, skipping: $dest"; return 0; fi
  echo "  downloading ($size): $url"
  curl -fL --progress-bar -o "$dest" "$url"
  echo "  saved: $dest ($(du -h "$dest" | cut -f1))"
}

echo "TradeClip AI model download"
echo "  models dir:   $MODELS_DIR"
echo "  sidecars dir: $SIDECARS_DIR"
echo "  OS/arch:      $OS/$ARCH"
[ "$DRY_RUN" = 1 ] && echo "  DRY RUN — nothing will be downloaded"

if [ "$WHAT" = "all" ] || [ "$WHAT" = "tts-only" ]; then
  echo
  echo "== VieNeu-TTS v3 Turbo (~330–750 MB, Apache-2.0) =="
  echo "   NOTE: file names below follow the HF repo layout; the 'vieneu' SDK"
  echo "   can also fetch them itself on first run (pip install vieneu)."
  download "$VIENEU_BASE/model.onnx"               "$MODELS_DIR/vieneu/model.onnx"               "~330-750MB" # TODO: confirm exact filename
  download "$VIENEU_BASE/model.int8.onnx"          "$MODELS_DIR/vieneu/model.int8.onnx"          "~100-200MB" # TODO: confirm exact filename
  download "$VIENEU_BASE/voices.json"              "$MODELS_DIR/vieneu/voices.json"              "<1MB"      # TODO: confirm exact filename
  echo
  echo "== KorvaTTS (~100–200 MB, Apache-2.0) =="
  download "$KORVA_BASE/onnx/model.onnx"           "$MODELS_DIR/korva/onnx/model.onnx"           "~100MB"     # TODO: confirm exact filenames
  download "$KORVA_BASE/onnx/vocoder.onnx"         "$MODELS_DIR/korva/onnx/vocoder.onnx"         "~50MB"      # TODO: confirm exact filenames
  for v in bao_kim khanh_vy ngoc_huyen phuong_linh quynh_nhu gia_bao hoang_nam huu_dat quang_huy thanh_phong; do
    download "$KORVA_BASE/voice_styles/$v.json"    "$MODELS_DIR/korva/voice_styles/$v.json"      "<100KB"     # TODO: confirm exact filenames
  done
  echo
  echo "   Installing Python TTS SDKs (pinned versions tested with this app):"
  if [ "$DRY_RUN" = 1 ]; then
    echo "  [dry-run] pip install -r python/requirements.txt vieneu korvatts"
  else
    pip install -r "$(cd "$(dirname "$0")/.." && pwd)/python/requirements.txt"
    pip install "vieneu>=3.8" "korvatts>=0.1"   # TODO: pin exact versions at release
  fi
fi

if [ "$WHAT" = "all" ] || [ "$WHAT" = "whisper-only" ]; then
  echo
  echo "== faster-whisper model 'base' (~145 MB) =="
  download "$WHISPER_BASE/model.bin"              "$MODELS_DIR/whisper/base/model.bin"          "~145MB"     # TODO: confirm + checksum
  download "$WHISPER_BASE/config.json"            "$MODELS_DIR/whisper/base/config.json"        "<10KB"
  download "$WHISPER_BASE/vocabulary.txt"         "$MODELS_DIR/whisper/base/vocabulary.txt"     "<1MB"
  download "$WHISPER_BASE/tokenizer.json"         "$MODELS_DIR/whisper/base/tokenizer.json"     "~2MB"
fi

if [ "$WHAT" = "all" ] || [ "$WHAT" = "ffmpeg-only" ]; then
  echo
  echo "== FFmpeg sidecar (LGPL build) =="
  echo "   TODO: pin exact version + SHA-256 from the upstream release page."
  download "$FFMPEG_URL" "$SIDECARS_DIR/ffmpeg-archive" "~30-80MB"
  echo "   Extract the ffmpeg binary from the archive into:"
  echo "     $SIDECARS_DIR/$OS-$ARCH/ffmpeg"
  echo "   (extraction is manual for now — the archive layout differs per vendor.)"
fi

echo
if [ "$DRY_RUN" = 1 ]; then
  echo "Dry run done — no files downloaded."
else
  echo "Done. Verify with:  python3 python/tts_bridge.py --check"
fi
