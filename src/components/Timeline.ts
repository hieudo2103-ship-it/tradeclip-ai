// Timeline — segment bar under the phone preview.
// Segments follow the chosen length; beat ticks come from the beat map
// (beat-sync ON) so cuts land on the beat.

import { buildBeatMap } from "../lib/beat-sync";

export interface TimelineSegment {
  label: string;
  start: number;
  end: number;
}

export function buildSegments(durationSec: number): TimelineSegment[] {
  const hookEnd = Math.min(5, durationSec * 0.15);
  const ctaStart = Math.max(durationSec - 5, durationSec * 0.85);
  return [
    { end: hookEnd, label: "Hook", start: 0 },
    { end: ctaStart, label: "Nội dung", start: hookEnd },
    { end: durationSec, label: "CTA", start: ctaStart },
  ];
}

export function createTimeline(
  durationSec: number,
  bpm: number,
  beatSyncEnabled: boolean,
  onSeek?: (t: number) => void,
): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "timeline";
  const segments = buildSegments(durationSec);
  const beats = beatSyncEnabled ? buildBeatMap(durationSec, bpm) : [];
  wrap.innerHTML = `
    <div class="timeline-track">
      ${segments.map((s) => `<div class="timeline-seg" style="left:${(s.start / durationSec) * 100}%;width:${((s.end - s.start) / durationSec) * 100}%"><span>${s.label}</span><em>${s.start}s – ${s.end}s</em></div>`).join("")}
      ${beats.map((b) => `<i class="beat-tick" style="left:${(b / durationSec) * 100}%"></i>`).join("")}
      <div class="timeline-playhead" style="left:0%"></div>
    </div>
    <p class="muted small">Độ dài ${durationSec}s · ${beatSyncEnabled ? `Khớp nhịp: ${bpm} BPM, ${beats.length} beat` : "Khớp nhịp: tắt"}</p>`;
  if (onSeek) {
    wrap.querySelector(".timeline-track")?.addEventListener("click", (e) => {
      const ev = e as MouseEvent;
      const track = ev.currentTarget as HTMLElement;
      const rect = track.getBoundingClientRect();
      const t = Math.max(0, Math.min(durationSec, ((ev.clientX - rect.left) / rect.width) * durationSec));
      onSeek(t);
    });
  }
  return wrap;
}

/** Move the playhead (0–100%). */
export function setTimelineProgress(timeline: HTMLElement, t: number, durationSec: number): void {
  const head = timeline.querySelector<HTMLElement>(".timeline-playhead");
  if (head) head.style.left = `${Math.min(100, (t / durationSec) * 100)}%`;
}
