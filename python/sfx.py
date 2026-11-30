#!/usr/bin/env python3
"""
sfx.py — Hidden sound effects for TradeClip AI exports.

The three SFX (card-swipe, money-down, final ting-ting) are NEVER shown
in the app UI — no SFX cards, no SFX list, no toggles on the page.
They exist only as audio mixed into the EXPORTED video's audio track
(render.py calls mix_sfx() at export time).

Synthesis (numpy, no external samples needed — the trial used Web Audio
synthesis only, which is not shippable; these are the real offline files):
  * swipe      — card-swipe noise burst, ~0.4 s: filtered white noise with
                 a fast attack / exponential decay (the "xoẹt xoẹt" sound).
  * money      — money-down low thump, ~0.35 s: 70 Hz sine burst + noise
                 click, decaying fast (cash landing / "xuống tiền").
  * ting       — final ting-ting, ~0.9 s: two bright sine tones
                 (E6 then B6) with long exponential decay, like a bell.

All SFX are written as 48 kHz mono 16-bit WAV (matches VieNeu output),
so they mix cleanly with the voiceover.

mix_sfx(audio_wav, events, out_wav) overlays the SFX onto a voiceover WAV
at the given times using ffmpeg (adelay + amix). Events are e.g.
    [{"time": 1.0, "kind": "swipe"}, {"time": 10.5, "kind": "money"},
     {"time": 14.2, "kind": "ting"}]
render.py derives these times from the project (entry moment, TP moment,
end of video) and snaps them to the music beat when music_bpm is set.
"""

from __future__ import annotations

import json
import os
import subprocess
import wave
from pathlib import Path

import numpy as np

SAMPLE_RATE = 48000

# Durations (seconds) of each synthesised effect.
DURATIONS = {"swipe": 0.4, "money": 0.35, "ting": 0.9}


def _write_wav(path: Path, samples: np.ndarray) -> Path:
    """Write float32 samples in [-1, 1] as 16-bit mono WAV @ 48 kHz."""
    pcm = np.clip(samples, -1.0, 1.0)
    pcm = (pcm * 32767).astype(np.int16)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(pcm.tobytes())
    return path


def synth_swipe(rng: np.random.Generator | None = None) -> np.ndarray:
    """Card-swipe: band-limited noise burst, fast attack, exp decay."""
    rng = rng or np.random.default_rng(7)
    n = int(DURATIONS["swipe"] * SAMPLE_RATE)
    t = np.arange(n) / SAMPLE_RATE
    noise = rng.standard_normal(n)
    # Simple one-pole low-pass to soften the noise into a "swish".
    alpha = 0.18
    filtered = np.zeros(n)
    acc = 0.0
    for i, x in enumerate(noise):
        acc += alpha * (x - acc)
        filtered[i] = acc
    envelope = np.exp(-t * 14.0) * (1 - np.exp(-t * 220.0))
    return filtered * envelope * 0.9


def synth_money() -> np.ndarray:
    """Money-down: low 70 Hz thump + short noise click, fast decay."""
    n = int(DURATIONS["money"] * SAMPLE_RATE)
    t = np.arange(n) / SAMPLE_RATE
    thump = np.sin(2 * np.pi * 70 * t) * np.exp(-t * 22.0)
    click = np.exp(-t * 300.0) * 0.5
    return (thump * 0.9 + click) * 0.9


def synth_ting() -> np.ndarray:
    """Final ting-ting: two bell tones (E6 then B6), long decay."""
    n = int(DURATIONS["ting"] * SAMPLE_RATE)
    t = np.arange(n) / SAMPLE_RATE
    first = np.sin(2 * np.pi * 1318.5 * t) * np.exp(-t * 6.0)
    second = np.zeros(n)
    start = int(0.28 * SAMPLE_RATE)
    t2 = t[start:] - 0.28
    second[start:] = np.sin(2 * np.pi * 1975.5 * t2) * np.exp(-t2 * 6.0)
    # Add a faint harmonic for bell brightness.
    first += 0.25 * np.sin(2 * np.pi * 2637.0 * t) * np.exp(-t * 9.0)
    return (first + second) * 0.5


SYNTH = {"swipe": synth_swipe, "money": synth_money, "ting": synth_ting}


def synth(kind: str, out: Path | None = None) -> Path:
    """Synthesise one SFX kind and write it as WAV. Returns the path."""
    if kind not in SYNTH:
        raise ValueError(f"unknown sfx kind {kind!r} (want one of {list(SYNTH)})")
    out = out or Path(f"sfx_{kind}.wav")
    return _write_wav(out, SYNTH[kind]())


def synth_all(out_dir: Path) -> dict[str, str]:
    """Synthesise all three SFX into out_dir. Returns {kind: path}.

    Existing non-empty WAVs are REUSED, not rewritten: in the installed
    app the bridge folder is a read-only resource, and the SFX are
    deterministic (fixed seed), so re-synthesis would be identical anyway.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    result: dict[str, str] = {}
    for kind in SYNTH:
        dest = out_dir / f"sfx_{kind}.wav"
        if dest.is_file() and dest.stat().st_size > 0:
            result[kind] = str(dest)
        else:
            result[kind] = str(synth(kind, dest))
    return result


def _wav_duration(path: Path) -> float:
    with wave.open(str(path), "rb") as w:
        return w.getnframes() / w.getframerate()


def mix_sfx(audio_wav: str | Path, events: list[dict],
            out_wav: str | Path, sfx_dir: str | Path | None = None,
            ffmpeg: str | None = None) -> dict:
    """Mix SFX events into a voiceover WAV using ffmpeg.

    events: [{"time": <seconds>, "kind": "swipe"|"money"|"ting"}, ...]
    Returns {"ok": True, "out": ..., "events": [...]} or {"ok": False, ...}.
    If `events` is empty the input is copied unchanged (still via ffmpeg,
    so the output is a clean 48 kHz WAV).
    `ffmpeg` defaults to $TRADECLIP_FFMPEG (the bundled ffmpeg.exe in the
    installed app) or "ffmpeg" on PATH.
    """
    ffmpeg = ffmpeg or os.environ.get("TRADECLIP_FFMPEG") or "ffmpeg"
    audio_wav, out_wav = Path(audio_wav), Path(out_wav)
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    sfx_dir = Path(sfx_dir) if sfx_dir else Path(__file__).resolve().parent / "sfx"
    files = synth_all(sfx_dir)

    inputs = ["-i", str(audio_wav)]
    filters = []
    for i, ev in enumerate(events):
        kind = ev["kind"]
        if kind not in files:
            return {"ok": False, "error": f"unknown sfx kind {kind!r}"}
        delay_ms = int(float(ev["time"]) * 1000)
        inputs += ["-i", files[kind]]
        # adelay expects ms per channel; mono -> single value.
        filters.append(f"[{i + 1}:a]adelay={delay_ms}:all=1[s{i}];")
    if events:
        mix_inputs = "".join(f"[s{i}]" for i in range(len(events)))
        filter_complex = (
            "".join(filters)
            + f"[0:a]{mix_inputs}amix=inputs={len(events) + 1}:"
              "normalize=0[mixed]"
        )
        cmd = [ffmpeg, "-y", *inputs, "-filter_complex", filter_complex,
               "-map", "[mixed]", "-c:a", "pcm_s16le", "-ar", "48000",
               str(out_wav)]
    else:
        cmd = [ffmpeg, "-y", "-i", str(audio_wav),
               "-c:a", "pcm_s16le", "-ar", "48000", str(out_wav)]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        return {"ok": False, "error": proc.stderr.strip().splitlines()[-1]
                if proc.stderr.strip() else "ffmpeg mix failed"}
    return {"ok": True, "out": str(out_wav),
            "duration_s": round(_wav_duration(out_wav), 3),
            "events": events}


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="Synthesise / mix TradeClip SFX.")
    ap.add_argument("--out-dir", default="sfx",
                    help="Directory to write sfx_*.wav into")
    ap.add_argument("--mix", help="Voiceover WAV to mix SFX into")
    ap.add_argument("--events", help='JSON list, e.g. [{"time":1.0,"kind":"swipe"}]')
    ap.add_argument("--out", help="Mixed output WAV (with --mix)")
    args = ap.parse_args()
    if args.mix:
        events = json.loads(args.events or "[]")
        print(json.dumps(mix_sfx(args.mix, events, args.out or "mixed.wav",
                                 args.out_dir), ensure_ascii=False, indent=2))
    else:
        print(json.dumps(synth_all(Path(args.out_dir)), indent=2))
