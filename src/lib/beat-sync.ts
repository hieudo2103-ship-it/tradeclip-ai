// Beat sync — SPEC.md §2.2 step 6.
// A beat map is computed from the music BPM; segment changes, caption
// changes, breakout candles and SFX are synced to the beat (toggle on/off).

export const DEFAULT_BPM = 118; // "Tự tin" — default built-in track.

export interface BeatSyncSettings {
  enabled: boolean;
  bpm: number;
}

export const DEFAULT_BEAT_SYNC: BeatSyncSettings = { bpm: DEFAULT_BPM, enabled: true };

/** Seconds between beats at a given BPM. */
export function beatIntervalSec(bpm: number): number {
  return bpm > 0 ? 60 / bpm : 60 / DEFAULT_BPM;
}

/** All beat times (seconds) from `offsetSec` up to `durationSec`. */
export function buildBeatMap(durationSec: number, bpm: number, offsetSec = 0): number[] {
  const interval = beatIntervalSec(bpm);
  const beats: number[] = [];
  for (let t = offsetSec; t <= durationSec + 1e-6; t += interval) {
    beats.push(Math.round(t * 1000) / 1000);
  }
  return beats;
}

/** First beat at or after time `t`. */
export function nextBeatAfter(beats: number[], t: number): number | null {
  for (const b of beats) {
    if (b >= t - 1e-6) return b;
  }
  return null;
}

/** Snap a time to the nearest beat (used when beat sync is ON). */
export function snapToBeat(beats: number[], t: number): number {
  if (beats.length === 0) return t;
  let best = beats[0];
  for (const b of beats) {
    if (Math.abs(b - t) < Math.abs(best - t)) best = b;
  }
  return best;
}

/** True when time `t` is on a beat (within tolerance). */
export function isOnBeat(beats: number[], t: number, toleranceSec = 0.05): boolean {
  return beats.some((b) => Math.abs(b - t) <= toleranceSec);
}
