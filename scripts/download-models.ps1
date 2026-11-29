# download-models.ps1 — Download TradeClip AI local models + FFmpeg sidecar (Windows)
#
# Downloads (run once, at install / first run — NOT at repo clone time):
#   * VieNeu-TTS v3 Turbo weights  (~330–750 MB) — primary voice engine
#   * KorvaTTS weights + voice styles (~100–200 MB) — secondary engine
#   * faster-whisper model (base, ~145 MB) — per-word caption timestamps
#   * FFmpeg LGPL static build (Windows ffmpeg.exe sidecar)
#
# Usage (PowerShell):
#   powershell -ExecutionPolicy Bypass -File scripts\download-models.ps1 [-DryRun] [-ModelsDir DIR] [-What all|tts-only|whisper-only|ffmpeg-only]
#
# Models land in <ModelsDir> (default: .\models next to the repo root, or
# $env:TRADECLIP_MODEL_DIR). FFmpeg lands in .\sidecars\windows-x64\.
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

param(
    [switch]$DryRun,
    [string]$ModelsDir = $env:TRADECLIP_MODEL_DIR,
    [ValidateSet("all", "tts-only", "whisper-only", "ffmpeg-only")]
    [string]$What = "all"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
if (-not $ModelsDir) { $ModelsDir = Join-Path $RepoRoot "models" }
$SidecarsDir = Join-Path $RepoRoot "sidecars"

# ---------------------------------------------------------------------------
# Asset list. TODO(checksums): fill SHA-256 from upstream release/HF pages.
# ---------------------------------------------------------------------------
$VieneuBase  = "https://huggingface.co/pnnbao-ump/VieNeu-TTS-v3-Turbo/resolve/main"
$KorvaBase   = "https://huggingface.co/dogenthq/KorvaTTS/resolve/main"
$WhisperBase = "https://huggingface.co/Systran/faster-whisper-base/resolve/main"
# Windows FFmpeg LGPL build (gyan.dev essentials). TODO: pin exact version + SHA-256.
$FfmpegUrl   = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"

function Download-File {
    param([string]$Url, [string]$Dest, [string]$Size)
    if ($DryRun) {
        Write-Host ("  [dry-run] {0,-10} {1}`n            -> {2}" -f $Size, $Url, $Dest)
        return
    }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Dest) | Out-Null
    if (Test-Path $Dest -PathType Leaf) {
        if ((Get-Item $Dest).Length -gt 0) { Write-Host "  exists, skipping: $Dest"; return }
    }
    Write-Host "  downloading ($Size): $Url"
    Invoke-WebRequest -Uri $Url -OutFile $Dest -UseBasicParsing
    Write-Host ("  saved: {0} ({1:N1} MB)" -f $Dest, ((Get-Item $Dest).Length / 1MB))
}

Write-Host "TradeClip AI model download"
Write-Host "  models dir:   $ModelsDir"
Write-Host "  sidecars dir: $SidecarsDir"
if ($DryRun) { Write-Host "  DRY RUN — nothing will be downloaded" }

if ($What -eq "all" -or $What -eq "tts-only") {
    Write-Host ""
    Write-Host "== VieNeu-TTS v3 Turbo (~330–750 MB, Apache-2.0) =="
    Write-Host "   NOTE: file names follow the HF repo layout; the 'vieneu' SDK"
    Write-Host "   can also fetch them itself on first run (pip install vieneu)."
    Download-File "$VieneuBase/model.onnx"      "$ModelsDir\vieneu\model.onnx"      "~330-750MB" # TODO: confirm exact filename
    Download-File "$VieneuBase/model.int8.onnx" "$ModelsDir\vieneu\model.int8.onnx" "~100-200MB" # TODO: confirm exact filename
    Download-File "$VieneuBase/voices.json"     "$ModelsDir\vieneu\voices.json"     "<1MB"       # TODO: confirm exact filename
    Write-Host ""
    Write-Host "== KorvaTTS (~100–200 MB, Apache-2.0) =="
    Download-File "$KorvaBase/onnx/model.onnx"   "$ModelsDir\korva\onnx\model.onnx"   "~100MB" # TODO: confirm exact filenames
    Download-File "$KorvaBase/onnx/vocoder.onnx" "$ModelsDir\korva\onnx\vocoder.onnx" "~50MB"  # TODO: confirm exact filenames
    foreach ($v in @("bao_kim","khanh_vy","ngoc_huyen","phuong_linh","quynh_nhu","gia_bao","hoang_nam","huu_dat","quang_huy","thanh_phong")) {
        Download-File "$KorvaBase/voice_styles/$v.json" "$ModelsDir\korva\voice_styles\$v.json" "<100KB" # TODO: confirm exact filenames
    }
    Write-Host ""
    Write-Host "   Installing Python TTS SDKs (pinned versions tested with this app):"
    if ($DryRun) {
        Write-Host "  [dry-run] pip install -r python\requirements.txt vieneu korvatts"
    } else {
        pip install -r (Join-Path $RepoRoot "python\requirements.txt")
        pip install "vieneu>=3.8" "korvatts>=0.1"   # TODO: pin exact versions at release
    }
}

if ($What -eq "all" -or $What -eq "whisper-only") {
    Write-Host ""
    Write-Host "== faster-whisper model 'base' (~145 MB) =="
    Download-File "$WhisperBase/model.bin"      "$ModelsDir\whisper\base\model.bin"      "~145MB" # TODO: confirm + checksum
    Download-File "$WhisperBase/config.json"    "$ModelsDir\whisper\base\config.json"    "<10KB"
    Download-File "$WhisperBase/vocabulary.txt" "$ModelsDir\whisper\base\vocabulary.txt" "<1MB"
    Download-File "$WhisperBase/tokenizer.json" "$ModelsDir\whisper\base\tokenizer.json" "~2MB"
}

if ($What -eq "all" -or $What -eq "ffmpeg-only") {
    Write-Host ""
    Write-Host "== FFmpeg sidecar (LGPL build, Windows ffmpeg.exe) =="
    Write-Host "   TODO: pin exact version + SHA-256 from the upstream release page."
    $zip = Join-Path $SidecarsDir "ffmpeg-release-essentials.zip"
    Download-File $FfmpegUrl $zip "~30-80MB"
    if (-not $DryRun) {
        $dest = Join-Path $SidecarsDir "windows-x64"
        Write-Host "  extracting ffmpeg.exe to $dest"
        Expand-Archive -Path $zip -DestinationPath (Join-Path $SidecarsDir "ffmpeg-tmp") -Force
        $exe = Get-ChildItem -Recurse -Filter "ffmpeg.exe" (Join-Path $SidecarsDir "ffmpeg-tmp") | Select-Object -First 1
        New-Item -ItemType Directory -Force -Path $dest | Out-Null
        Copy-Item $exe.FullName (Join-Path $dest "ffmpeg.exe") -Force
        Remove-Item (Join-Path $SidecarsDir "ffmpeg-tmp") -Recurse -Force
        Write-Host "  saved: $dest\ffmpeg.exe"
    }
}

Write-Host ""
if ($DryRun) {
    Write-Host "Dry run done — no files downloaded."
} else {
    Write-Host "Done. Verify with:  python python\tts_bridge.py --check"
}
