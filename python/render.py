#!/usr/bin/env python3
"""
render.py — REAL video render path for TradeClip AI (Pillow + FFmpeg).

Replaces the trial's browser-only preview with an actual 1080x1920 MP4.
Called by the Rust backend (or run directly for testing):

    python3 render.py --project project.json --audio audio.wav --out out.mp4
    python3 render.py --smoke-test [--out out/smoke-test.mp4]

project.json:
    {
      "pair": "XAUUSD", "topic": "Bull Flag", "layout": "chart",
      "duration_s": 15,
      "script_segments": [{"text": "...", "start": 0.0, "end": 5.0,
                            "words": [{"word": "..", "start": 0.0, "end": 0.4}]}],
      "entry": 2650.0, "sl": 2639.4, "tp": 2671.2, "current": 2645.2,
      "music_bpm": 120, "chart_speed": 1.5, "seed": "abc123",
      "simulated": true,            // optional; chart_data decides if absent
      "sfx_events": [{"time": 1.0, "kind": "swipe"}]   // optional
    }

Pipeline:
  1. Validate the trade plan (SPEC.md §4) when entry/sl/tp are present.
     Invalid plan -> exit 4, NO video is rendered (export is blocked).
  2. Candles from chart_data.get_candles() — real H1 if PRICE_API_URL is
     set, otherwise deterministic simulated candles (flagged in the frame).
  3. Draw keyframes with Pillow at 2 fps distinct frames (TradingView-style:
     dark #131722, green/red candles + wicks, grid, price axis right with
     current-price label, time axis hours, volume, EMA 9, Entry/SL/TP dashed
     lines, pair name, caption band, centred 2-line risk warning).
     ffmpeg duplicates the keyframes to 30 fps (`-vf fps=30`), so a 15 s
     video needs only 30 drawn frames instead of 450 — fast, same look.
  4. Voiceover audio (--audio) is mixed with the hidden SFX (sfx.py:
     swipe at entry, money-down at TP, ting-ting at the end) — SFX are
     mixed into the EXPORT audio track only, never shown in any UI.
     If --audio is missing: render a SILENT video and report it; never
     invent voice audio.
  5. ffmpeg encodes libx264 + yuv420p + AAC, 30 fps, 1080x1920.
  6. ffprobe verifies width/height/duration; result printed as JSON.

Frame rules (from the trial, SPEC.md §6):
  * NO word "karaoke" inside the frame. NO "biểu đồ thật H1" label.
    H1 appears only small on the time axis, like a real chart.
  * Captions: voice-first. If a segment carries real per-word timestamps
    (from tts_bridge --timestamps / faster-whisper), the gold-highlighted
    word follows them exactly. Otherwise words share the segment evenly
    (fallback only — the real path always has timestamps).
  * Caption line breaks: by phrase, balanced lines, max 2 lines in the
    band, no orphan single word on a line.
  * Risk warning: centred, 2 lines, small muted text, never a 3rd line.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from chart_data import ema, get_candles  # noqa: E402
from sfx import mix_sfx  # noqa: E402

W, H = 1080, 1920
FPS = 30
KEYFRAME_FPS = 2  # distinct frames drawn per second; ffmpeg duplicates to 30

BG = (19, 23, 34)            # #131722 TradingView dark
GRID = (42, 46, 64)
TEXT = (217, 219, 224)
MUTED = (138, 143, 158)
GREEN = (38, 166, 154)       # up candle
RED = (239, 83, 80)          # down candle
GOLD = (255, 215, 0)         # active caption word
EMA_COLOR = (255, 152, 0)
ENTRY_COLOR = (41, 98, 255)
SL_COLOR = (239, 83, 80)
TP_COLOR = (38, 166, 154)
RISK_WARNING = ("Chỉ để học tập, không phải lời khuyên đầu tư.",
                "Giao dịch Forex/CFD tiềm ẩn rủi ro cao.")

FONT_PATHS = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    r"C:\Windows\Fonts\arial.ttf",
    r"C:\Windows\Fonts\arialbd.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
]


def find_font(bold: bool = False):
    from PIL import ImageFont
    for p in FONT_PATHS:
        if bold and "Bold" not in p and "arialbd" not in p:
            continue
        if not bold and ("Bold" in p or "arialbd" in p):
            continue
        if Path(p).exists():
            try:
                return lambda size: ImageFont.truetype(p, size)
            except Exception:
                continue
    from PIL import ImageFont as _IF
    return lambda size: _IF.load_default()


FONT = find_font(bold=False)
FONT_BOLD = find_font(bold=True)


# ---------------------------------------------------------------------------
# Trade-plan validation (SPEC.md §4) — export is blocked on violation.
# ---------------------------------------------------------------------------
def validate_trade_plan(p: dict) -> dict:
    """Return {"ok": True, "rr": ...} or {"ok": False, "error": ...}."""
    entry, sl, tp, current = p.get("entry"), p.get("sl"), p.get("tp"), p.get("current")
    if entry is None or sl is None or tp is None:
        return {"ok": True, "rr": None, "note": "non-trade layout, validator in observe mode"}
    entry, sl, tp = float(entry), float(sl), float(tp)
    is_long = tp > entry
    if is_long and not (sl < entry < tp):
        return {"ok": False, "error": f"invalid long plan: need SL < Entry < TP, got SL={sl} Entry={entry} TP={tp}"}
    if not is_long and not (tp < entry < sl):
        return {"ok": False, "error": f"invalid short plan: need TP < Entry < SL, got TP={tp} Entry={entry} SL={sl}"}
    if current is not None:
        current = float(current)
        if is_long and (current >= tp or current <= sl):
            return {"ok": False, "error": f"current price {current} already passed TP {tp} or SL {sl} — plan invalid"}
        if not is_long and (current <= tp or current >= sl):
            return {"ok": False, "error": f"current price {current} already passed TP {tp} or SL {sl} — plan invalid"}
        if is_long and current > entry:
            return {"ok": False, "error": f"current price {current} already past Entry {entry} (long) — plan invalid"}
        if not is_long and current < entry:
            return {"ok": False, "error": f"current price {current} already past Entry {entry} (short) — plan invalid"}
    risk = abs(entry - sl)
    reward = abs(tp - entry)
    rr = round(reward / risk, 2) if risk else None
    return {"ok": True, "rr": rr, "direction": "long" if is_long else "short"}


# ---------------------------------------------------------------------------
# Caption line breaking: by phrase, balanced, no orphan single word.
# ---------------------------------------------------------------------------
def wrap_caption(text: str, font, max_width: int, max_lines: int = 2) -> list[str]:
    """Break `text` into <= max_lines balanced lines.

    Splits on phrase boundaries (commas/semicolons) first, then fills lines
    greedily; if the last line would be a single word, pull one word back
    from the previous line so no orphan word sits alone.
    """
    from PIL import ImageDraw
    from PIL import Image as _Img
    probe = ImageDraw.Draw(_Img.new("RGB", (10, 10)))

    def width(s: str) -> int:
        return int(probe.textlength(s, font=font))

    # Rebuild phrase chunks: keep words grouped by original phrase.
    chunks: list[list[str]] = []
    for part in text.replace(";", ",").split(","):
        words = part.split()
        if words:
            chunks.append(words)
    words: list[str] = [w for c in chunks for w in c]

    lines: list[str] = []
    cur: list[str] = []
    for w in words:
        trial = " ".join(cur + [w])
        if cur and width(trial) > max_width:
            lines.append(" ".join(cur))
            cur = [w]
        else:
            cur.append(w)
    if cur:
        lines.append(" ".join(cur))
    # Merge down to max_lines by joining the shortest adjacent pair.
    while len(lines) > max_lines:
        i = min(range(len(lines) - 1), key=lambda k: len(lines[k]) + len(lines[k + 1]))
        lines[i:i + 2] = [lines[i] + " " + lines[i + 1]]
    # No orphan single word on the last line.
    if len(lines) > 1 and len(lines[-1].split()) == 1 and len(lines[-2].split()) > 1:
        prev = lines[-2].split()
        lines[-2] = " ".join(prev[:-1])
        lines[-1] = prev[-1] + " " + lines[-1]
    return lines


def active_word(segment: dict, t: float) -> str | None:
    """Gold-highlighted word at time t: real timestamps if present, else
    even split across the segment (fallback only)."""
    words = segment.get("words")
    text = segment.get("text", "")
    if words:
        for w in words:
            if w["start"] <= t < w["end"]:
                return w["word"]
        return None
    plain = text.split()
    dur = max(segment["end"] - segment["start"], 0.01)
    idx = min(int((t - segment["start"]) / dur * len(plain)), len(plain) - 1)
    return plain[idx] if plain else None


# ---------------------------------------------------------------------------
# Frame drawing (Pillow, TradingView-style)
# ---------------------------------------------------------------------------
def _dashed_line(draw, x0, y0, x1, y1, fill, dash=10, gap=7, width=3):
    total = math.hypot(x1 - x0, y1 - y0)
    if total == 0:
        return
    dx, dy = (x1 - x0) / total, (y1 - y0) / total
    d = 0.0
    while d < total:
        seg = min(dash, total - d)
        draw.line([(x0 + dx * d, y0 + dy * d), (x0 + dx * (d + seg), y0 + dy * (d + seg))],
                  fill=fill, width=width)
        d += dash + gap


def draw_frame(project: dict, candles: list[dict], t: float) -> "Image.Image":
    from PIL import Image, ImageDraw

    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    duration = float(project["duration_s"])
    chart_speed = float(project.get("chart_speed", 1.5))
    pair = project.get("pair", "XAUUSD")
    topic = project.get("topic", "")
    entry, sl, tp = project.get("entry"), project.get("sl"), project.get("tp")
    current = project.get("current")
    simulated = project.get("simulated", True)

    # --- header ------------------------------------------------------------
    d.text((48, 44), pair, font=FONT_BOLD(64), fill=TEXT)
    if topic:
        d.text((48, 122), topic, font=FONT(34), fill=MUTED)
    if simulated:
        flag = "Dữ liệu mô phỏng"
        fw = d.textlength(flag, font=FONT_BOLD(28))
        d.rounded_rectangle([W - 48 - fw - 28, 52, W - 48, 52 + 48],
                            radius=24, fill=(58, 42, 10), outline=(255, 176, 32))
        d.text((W - 48 - fw - 14, 62), flag, font=FONT_BOLD(28), fill=(255, 200, 80))

    # --- chart geometry ----------------------------------------------------
    chart_x0, chart_x1 = 48, 880          # price axis occupies 880..1056
    chart_y0, chart_y1 = 210, 1080
    vol_y0, vol_y1 = 1100, 1200

    closes = [c["c"] for c in candles]
    lo = min(c["l"] for c in candles)
    hi = max(c["h"] for c in candles)
    for v in [x for x in (entry, sl, tp, current) if x is not None]:
        lo, hi = min(lo, v), max(hi, v)
    pad = (hi - lo) * 0.08 or 1
    lo, hi = lo - pad, hi + pad

    def px(i: int) -> float:
        return chart_x0 + (i + 0.5) * (chart_x1 - chart_x0) / max(len(candles), 1)

    def py(price: float) -> float:
        return chart_y1 - (price - lo) / (hi - lo) * (chart_y1 - chart_y0)

    # grid + price labels
    for k in range(5):
        price = lo + (hi - lo) * k / 4
        y = py(price)
        d.line([(chart_x0, y), (chart_x1, y)], fill=GRID, width=2)
        label = f"{price:,.2f}" if abs(price) >= 100 else f"{price:.4f}"
        d.text((chart_x1 + 10, y - 16), label, font=FONT(26), fill=MUTED)
    for k in range(6):
        x = chart_x0 + (chart_x1 - chart_x0) * k / 5
        d.line([(x, chart_y0), (x, chart_y1)], fill=GRID, width=1)

    # chart progress: candles revealed over the video, remapped by speed
    progress = min(1.0, (t / duration) * chart_speed) if duration else 1.0
    visible = max(1, int(math.ceil(len(candles) * progress)))
    shown = candles[:visible]

    # candles + wicks
    bw = (chart_x1 - chart_x0) / max(len(candles), 1) * 0.62
    for i, c in enumerate(shown):
        x = px(i)
        color = GREEN if c["c"] >= c["o"] else RED
        d.line([(x, py(c["h"])), (x, py(c["l"]))], fill=color, width=3)
        d.rectangle([x - bw / 2, py(max(c["o"], c["c"])),
                     x + bw / 2, py(min(c["o"], c["c"]))], fill=color)
    # last-candle live wiggle (small, keeps the chart alive)
    if shown:
        last = shown[-1]
        wiggle = math.sin(t * 2.2) * (hi - lo) * 0.0012
        d.ellipse([px(len(shown) - 1) - 7, py(last["c"] + wiggle) - 7,
                   px(len(shown) - 1) + 7, py(last["c"] + wiggle) + 7],
                  fill=(255, 255, 255))

    # EMA 9
    ema_vals = ema(closes, 9)
    pts = [(px(i), py(v)) for i, v in enumerate(ema_vals[:visible]) if v is not None]
    if len(pts) > 1:
        d.line(pts, fill=EMA_COLOR, width=4)

    # volume bars
    vmax = max(c["v"] for c in candles) or 1
    for i, c in enumerate(shown):
        x = px(i)
        vh = (c["v"] / vmax) * (vol_y1 - vol_y0)
        color = GREEN if c["c"] >= c["o"] else RED
        d.rectangle([x - bw / 2, vol_y1 - vh, x + bw / 2, vol_y1],
                    fill=tuple(int(v * 0.55) for v in color))

    # time axis (hours) BELOW the volume bars, small "H1" like a real chart
    for k in range(5):
        idx = min(int(k / 4 * (len(candles) - 1)), len(candles) - 1)
        ts = datetime.fromtimestamp(candles[idx]["t"], tz=timezone.utc)
        d.text((chart_x0 + (chart_x1 - chart_x0) * k / 4 - 30, vol_y1 + 10),
               ts.strftime("%H:00"), font=FONT(26), fill=MUTED)
    d.text((chart_x0, vol_y1 + 48), "H1", font=FONT_BOLD(26), fill=MUTED)

    # Entry / SL / TP dashed lines + labels (pill at the LEFT inside the
    # chart — the right axis strip is too narrow for "Entry 2,650.00")
    def level_line(price, color, name):
        y = py(price)
        _dashed_line(d, chart_x0, y, chart_x1, y, color)
        label = f"{name} {price:,.2f}" if abs(price) >= 100 else f"{name} {price:.4f}"
        tw = d.textlength(label, font=FONT_BOLD(28))
        d.rectangle([chart_x0 + 8, y - 20, chart_x0 + 8 + tw + 16, y + 22], fill=color)
        d.text((chart_x0 + 16, y - 14), label, font=FONT_BOLD(28), fill=(255, 255, 255))

    if entry is not None:
        level_line(float(entry), ENTRY_COLOR, "Entry")
    if sl is not None:
        level_line(float(sl), SL_COLOR, "SL")
    if tp is not None:
        level_line(float(tp), TP_COLOR, "TP")

    # current price label on the right axis
    if current is not None:
        y = py(float(current))
        label = f"{float(current):,.2f}" if abs(float(current)) >= 100 else f"{float(current):.4f}"
        tw = d.textlength(label, font=FONT_BOLD(30))
        d.rounded_rectangle([chart_x1 + 8, y - 22, chart_x1 + 8 + tw + 18, y + 24],
                            radius=8, fill=(255, 255, 255))
        d.text((chart_x1 + 17, y - 15), label, font=FONT_BOLD(30), fill=(0, 0, 0))

    # --- caption band ------------------------------------------------------
    seg = None
    for s in project.get("script_segments", []):
        if s["start"] <= t < s["end"] or (t >= s["end"] and s is project["script_segments"][-1]):
            seg = s
            break
    band_y0, band_y1 = 1300, 1640
    d.rounded_rectangle([40, band_y0, W - 40, band_y1], radius=28,
                        fill=(10, 12, 20), outline=(58, 62, 80))
    if seg:
        font_cap = FONT_BOLD(52)
        lines = wrap_caption(seg["text"], font_cap, W - 160, max_lines=2)
        active = active_word(seg, t)
        lh = 68
        total_h = lh * len(lines)
        y = band_y0 + (band_y1 - band_y0 - total_h) // 2 + 6
        for line in lines:
            words = line.split()
            widths = [d.textlength(w + " ", font=font_cap) for w in words]
            x = (W - sum(widths)) // 2
            for w, wdt in zip(words, widths):
                fill = GOLD if (active and w.strip(".,!?") == active.strip(".,!?")) else TEXT
                d.text((x, y), w, font=font_cap, fill=fill)
                x += wdt
            y += lh

    # --- risk warning: centred, exactly 2 lines, small + muted ------------
    y = 1700
    for line in RISK_WARNING:
        tw = d.textlength(line, font=FONT(30))
        d.text(((W - tw) / 2, y), line, font=FONT(30), fill=MUTED)
        y += 44

    # --- progress bar ------------------------------------------------------
    frac = min(1.0, t / duration) if duration else 0
    d.rectangle([0, H - 14, W, H], fill=(30, 34, 48))
    d.rectangle([0, H - 14, W * frac, H], fill=GOLD)

    return img


# ---------------------------------------------------------------------------
# SFX event derivation (entry -> swipe, TP -> money, end -> ting-ting)
# ---------------------------------------------------------------------------
def derive_sfx_events(project: dict) -> list[dict]:
    if project.get("sfx_events"):
        return project["sfx_events"]
    duration = float(project["duration_s"])
    events = [{"time": 1.0, "kind": "swipe"}]
    tp_time = None
    for s in project.get("script_segments", []):
        if "TP" in s.get("text", "") or "chốt" in s.get("text", "").lower():
            tp_time = (s["start"] + s["end"]) / 2
            break
    events.append({"time": tp_time if tp_time is not None else duration * 0.7,
                   "kind": "money"})
    events.append({"time": max(duration - 0.9, 0.5), "kind": "ting"})
    bpm = project.get("music_bpm")
    if bpm:
        beat = 60.0 / float(bpm)
        for ev in events:
            ev["time"] = round(round(ev["time"] / beat) * beat, 3)
    return events


# ---------------------------------------------------------------------------
# Encode + verify
# ---------------------------------------------------------------------------
def run(cmd: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, text=True)


# ---------------------------------------------------------------------------
# FFmpeg / ffprobe resolution.
#
# "Full" install: the app bundles ffmpeg.exe (LGPL static build, gyan.dev)
# as a Tauri resource and the Rust backend passes its path via the
# TRADECLIP_FFMPEG env var (or --ffmpeg). Priority:
#   1. --ffmpeg / --ffprobe flags
#   2. $TRADECLIP_FFMPEG / $TRADECLIP_FFPROBE
#   3. ffmpeg / ffprobe on PATH (dev machines)
# ffprobe is OPTIONAL: without it, verification falls back to parsing
# `ffmpeg -i` output, so only ffmpeg.exe needs to be bundled.
# ---------------------------------------------------------------------------
def resolve_tool(env_var: str, flag: str | None, name: str) -> str | None:
    if flag:
        return flag
    env = os.environ.get(env_var)
    if env and Path(env).is_file():
        return env
    return shutil.which(name)


def _probe_via_ffmpeg(ffmpeg: str, path: Path) -> dict:
    """Read width/height/duration from `ffmpeg -i` (no ffprobe needed)."""
    proc = run([ffmpeg, "-hide_banner", "-i", str(path)])
    text = proc.stderr or ""
    m_res = re.search(r"Video:.*?(\d{3,5})x(\d{3,5})", text)
    m_dur = re.search(r"Duration: (\d+):(\d+):([\d.]+)", text)
    if not m_res or not m_dur:
        return {"ok": False, "error": "could not parse ffmpeg -i output"}
    h, m, s = int(m_dur.group(1)), int(m_dur.group(2)), float(m_dur.group(3))
    return {
        "ok": True,
        "width": int(m_res.group(1)),
        "height": int(m_res.group(2)),
        "video_codec": None,
        "duration_s": round(h * 3600 + m * 60 + s, 3),
        "has_audio": "Audio:" in text,
        "audio_codec": None,
    }


def ffprobe_info(path: Path, ffprobe: str | None = None,
                 ffmpeg: str | None = None) -> dict:
    if ffprobe:
        proc = run([ffprobe, "-v", "quiet", "-print_format", "json",
                    "-show_format", "-show_streams", str(path)])
        if proc.returncode != 0:
            return {"ok": False, "error": proc.stderr.strip()[:500]}
        data = json.loads(proc.stdout)
        video = next((s for s in data.get("streams", []) if s["codec_type"] == "video"), None)
        audio = next((s for s in data.get("streams", []) if s["codec_type"] == "audio"), None)
        return {
            "ok": True,
            "width": video["width"] if video else None,
            "height": video["height"] if video else None,
            "video_codec": video["codec_name"] if video else None,
            "duration_s": round(float(data["format"]["duration"]), 3),
            "has_audio": audio is not None,
            "audio_codec": audio["codec_name"] if audio else None,
        }
    # No ffprobe (bundled install): parse `ffmpeg -i` instead.
    if ffmpeg:
        return _probe_via_ffmpeg(ffmpeg, path)
    return {"ok": False, "error": "no ffprobe and no ffmpeg to probe with"}


def render(project: dict, audio: Path | None, out: Path,
           workdir: Path, ffmpeg: str | None = None,
           ffprobe: str | None = None) -> dict:
    t0 = time.perf_counter()
    ffmpeg = ffmpeg or resolve_tool("TRADECLIP_FFMPEG", None, "ffmpeg")
    if not ffmpeg:
        return {"ok": False, "error": "ffmpeg not found",
                "action": "setup_ffmpeg",
                "detail": ("No bundled ffmpeg.exe and none on PATH — run the "
                           "app's first-run setup (it downloads the LGPL "
                           "static build) or install FFmpeg manually.")}
    ffprobe = ffprobe or resolve_tool("TRADECLIP_FFPROBE", None, "ffprobe")
    validation = validate_trade_plan(project)
    if not validation["ok"]:
        return {"ok": False, "error": validation["error"],
                "action": "fix_trade_plan", "validation": validation}

    duration = float(project["duration_s"])
    candles_data = get_candles(project.get("pair", "XAUUSD"),
                               date=project.get("date"),
                               end_price=project.get("current"))
    project["simulated"] = project.get("simulated", candles_data["simulated"])
    candles = candles_data["candles"]

    # --- draw keyframes (2 fps distinct) -----------------------------------
    frames_dir = workdir / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)
    n_frames = max(1, int(math.ceil(duration * KEYFRAME_FPS)))
    for i in range(n_frames):
        t = min(i / KEYFRAME_FPS, duration - 0.001)
        img = draw_frame(project, candles, t)
        img.save(frames_dir / f"frame_{i:04d}.png")
    draw_s = round(time.perf_counter() - t0, 2)

    # --- audio: voiceover + hidden SFX mix ---------------------------------
    # SFX are synthesised into the temp workdir, NOT into the bridge folder:
    # in the installed app the bridge folder is a read-only resource.
    audio_note = None
    mixed = None
    if audio and audio.exists():
        events = derive_sfx_events(project)
        mixed_path = workdir / "audio_mixed.wav"
        res = mix_sfx(audio, events, mixed_path,
                      sfx_dir=workdir / "sfx", ffmpeg=ffmpeg)
        if res["ok"]:
            mixed = mixed_path
            audio_note = f"voiceover + SFX mixed ({len(events)} events)"
        else:
            mixed = audio  # fall back to raw voiceover, never block the video
            audio_note = f"SFX mix failed ({res.get('error')}); used raw voiceover"
    else:
        audio_note = "no audio supplied — silent video rendered (no voice invented)"

    # --- encode -------------------------------------------------------------
    cmd = [ffmpeg, "-y",
           "-framerate", str(KEYFRAME_FPS),
           "-i", str(frames_dir / "frame_%04d.png")]
    if mixed is not None:
        cmd += ["-i", str(mixed), "-af", f"apad=whole_dur={duration}",
                "-map", "0:v", "-map", "1:a"]
    else:
        cmd += ["-an"]
    cmd += ["-vf", f"fps={FPS},format=yuv420p",
            "-c:v", "libx264", "-preset", "medium", "-crf", "20",
            "-r", str(FPS)]
    if mixed is not None:
        cmd += ["-c:a", "aac", "-b:a", "160k"]
    cmd += ["-t", str(duration), "-movflags", "+faststart", str(out)]
    enc_t0 = time.perf_counter()
    proc = run(cmd)
    enc_s = round(time.perf_counter() - enc_t0, 2)
    if proc.returncode != 0:
        return {"ok": False, "error": "ffmpeg encode failed",
                "ffmpeg_stderr": proc.stderr.strip().splitlines()[-5:]}

    probe = ffprobe_info(out, ffprobe=ffprobe, ffmpeg=ffmpeg)
    total_s = round(time.perf_counter() - t0, 2)
    ok_dims = probe.get("width") == W and probe.get("height") == H
    ok_dur = abs(probe.get("duration_s", 0) - duration) <= 0.6
    return {
        "ok": bool(ok_dims and ok_dur and probe.get("ok")),
        "out": str(out),
        # Alias the Rust backend expects (render_video reads video_path).
        "video_path": str(out),
        "width": probe.get("width"), "height": probe.get("height"),
        "duration_s": probe.get("duration_s"),
        "expected_duration_s": duration,
        "has_audio": probe.get("has_audio"),
        "audio_note": audio_note,
        "video_codec": probe.get("video_codec"),
        "audio_codec": probe.get("audio_codec"),
        "simulated_data": project["simulated"],
        "chart_source": candles_data["source"],
        "chart_fetch_time": candles_data["fetch_time"],
        "trade_plan": validation,
        "frames_drawn": n_frames,
        "keyframe_fps": KEYFRAME_FPS,
        "draw_time_s": draw_s,
        "encode_time_s": enc_s,
        "total_time_s": total_s,
        "verification": {"dimensions_1080x1920": ok_dims,
                         "duration_matches": ok_dur},
    }


SAMPLE_PROJECT = {
    "pair": "XAUUSD",
    "topic": "Bull Flag",
    "layout": "chart",
    "duration_s": 15,
    "script_segments": [
        {"text": "Vàng đang tạo cờ tăng sau cú bứt phá mạnh.", "start": 0.0, "end": 5.0},
        {"text": "Entry 2650, cắt lỗ 2639, chốt lời 2671.", "start": 5.0, "end": 10.0},
        {"text": "Tỉ lệ lời lỗ 1:2. Nhớ quản lý vốn nhé!", "start": 10.0, "end": 15.0},
    ],
    "entry": 2650.0, "sl": 2639.4, "tp": 2671.2, "current": 2645.2,
    "music_bpm": 120, "chart_speed": 1.5, "seed": "smoke-test",
    "simulated": True,
}


def smoke_test(out: Path, ffmpeg: str | None = None,
               ffprobe: str | None = None) -> dict:
    """Render a real 15 s sample video with a generated tone as audio."""
    ffmpeg = ffmpeg or resolve_tool("TRADECLIP_FFMPEG", None, "ffmpeg")
    if not ffmpeg:
        return {"ok": False, "error": "ffmpeg not found",
                "action": "setup_ffmpeg"}
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="tradeclip-smoke-") as td:
        workdir = Path(td)
        tone = workdir / "tone.wav"
        proc = run([ffmpeg, "-y", "-f", "lavfi",
                    "-i", "sine=frequency=440:duration=15",
                    "-c:a", "pcm_s16le", "-ar", "48000", str(tone)])
        if proc.returncode != 0:
            return {"ok": False, "error": "could not generate test tone audio",
                    "ffmpeg_stderr": proc.stderr.strip().splitlines()[-3:]}
        result = render(dict(SAMPLE_PROJECT), tone, out, workdir,
                        ffmpeg=ffmpeg, ffprobe=ffprobe)
        result["smoke_test"] = True
        result["note"] = ("Tone audio stands in for the real TTS voiceover "
                          "(no model installed yet). Video frames, chart, "
                          "captions and SFX mix are the real pipeline.")
        return result


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="TradeClip AI real render path (Pillow + FFmpeg).")
    ap.add_argument("--project", help="Project JSON file")
    ap.add_argument("--project-json",
                    help="Project JSON inline (as passed by the Rust backend: "
                         "render_video --project-json '<json>')")
    ap.add_argument("--audio", help="Voiceover WAV (optional; silent video if omitted)")
    ap.add_argument("--out", help="Output MP4 path (default: out/<pair>-<timestamp>.mp4)")
    ap.add_argument("--ffmpeg", help="ffmpeg binary (default: $TRADECLIP_FFMPEG or ffmpeg on PATH)")
    ap.add_argument("--ffprobe", help="ffprobe binary (optional; falls back to parsing `ffmpeg -i`)")
    ap.add_argument("--smoke-test", action="store_true",
                    help="Render the built-in 15 s XAUUSD sample and verify it")
    args = ap.parse_args(argv)

    ffmpeg = resolve_tool("TRADECLIP_FFMPEG", args.ffmpeg, "ffmpeg")
    ffprobe = resolve_tool("TRADECLIP_FFPROBE", args.ffprobe, "ffprobe")
    if args.smoke_test:
        out = Path(args.out or (PROJECT_ROOT / "out" / "smoke-test.mp4"))
        result = smoke_test(out, ffmpeg=ffmpeg, ffprobe=ffprobe)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0 if result["ok"] else 1

    # Contract fix 2026-11-28: the Rust backend calls
    #   render.py --project-json '<json>'   (no --project file, no --out)
    # so --project-json must work and --out must have a sane default.
    if args.project_json:
        try:
            project = json.loads(args.project_json)
        except json.JSONDecodeError as e:
            print(json.dumps({"ok": False, "error": f"Project JSON không hợp lệ: {e}"},
                             ensure_ascii=False))
            return 2
    elif args.project:
        project = json.loads(Path(args.project).read_text(encoding="utf-8"))
    else:
        ap.error("--project or --project-json is required (or use --smoke-test)")
    # Audio: explicit --audio wins, else the voiceover path embedded in
    # the project by the frontend (tts_synthesize -> audio_path).
    audio = None
    if args.audio:
        audio = Path(args.audio)
    elif project.get("audio_path"):
        audio = Path(project["audio_path"])
    if args.out:
        out = Path(args.out)
    else:
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        pair = str(project.get("pair", "video")).replace("/", "_")
        out = PROJECT_ROOT / "out" / f"{pair}-{stamp}.mp4"
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="tradeclip-render-") as td:
        result = render(project, audio, out, Path(td),
                        ffmpeg=ffmpeg, ffprobe=ffprobe)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["ok"] else 1


PROJECT_ROOT = Path(__file__).resolve().parent.parent

if __name__ == "__main__":
    sys.exit(main())
