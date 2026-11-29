// PreviewStudio — Step 2 "Xem trước & Âm thanh", phone preview (left).
// TradingView-style canvas chart: green/red candles with wicks, grid,
// price axis right with current price, time axis below (hours), volume,
// EMA 9, Entry/SL/TP dashed lines. Captions at the bottom, gold active
// word, small centred 2-line risk warning, "Dữ liệu mô phỏng" flag when
// no real price is available. No "karaoke" label inside the frame.
// Chart speed 1x/1.5x/2x remaps chart progress only — never voice/captions.

import { activeWordAt, alignWordsToCaptions, captionCueAt, formatRiskWarning, splitCaptionLines, splitIntoPhrases, type CaptionCue, type TimedWord } from "../lib/captions";
import { fnv1aHash } from "../lib/seed";
import type { TradePlan } from "../lib/trade-plan";
import { createTimeline, setTimelineProgress } from "./Timeline";
import { speakPreview, stopPreviewSpeech, voiceById } from "./VoicePicker";

export interface Candle {
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic simulated H1 candles around the plan's current price. */
export function generateCandles(plan: TradePlan, count = 42, seedKey = ""): Candle[] {
  const rand = mulberry32(fnv1aHash(`${plan.pair}|${seedKey}`));
  const candles: Candle[] = [];
  let price = plan.current * 0.985;
  const step = plan.current * 0.0012;
  for (let i = 0; i < count; i++) {
    const drift = i > count * 0.6 ? step * 0.55 : 0;
    const o = price;
    const c = o + (rand() - 0.48) * step * 2 + drift;
    const h = Math.max(o, c) + rand() * step * 0.7;
    const l = Math.min(o, c) - rand() * step * 0.7;
    candles.push({ c, h, l, o, v: 20 + rand() * 80 });
    price = c;
  }
  return candles;
}

export function drawChart(
  canvas: HTMLCanvasElement,
  candles: Candle[],
  plan: TradePlan | null,
  progress: number,
  showPlan: boolean,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  const padR = 64;
  const padB = 64;
  const chartH = H - padB - 8;
  const volH = 56;
  const priceH = chartH - volH - 10;
  ctx.fillStyle = "#0b0b0e";
  ctx.fillRect(0, 0, W, H);

  let hi = -Infinity;
  let lo = Infinity;
  for (const c of candles) {
    hi = Math.max(hi, c.h);
    lo = Math.min(lo, c.l);
  }
  if (plan && showPlan) {
    hi = Math.max(hi, plan.tp * 1.001);
    lo = Math.min(lo, plan.sl * 0.999);
  }
  const pad = (hi - lo) * 0.08;
  hi += pad;
  lo -= pad;
  const y = (p: number) => 8 + ((hi - p) / (hi - lo)) * priceH;

  // Grid + price labels (right axis).
  ctx.strokeStyle = "rgba(255,255,255,0.07)";
  ctx.fillStyle = "#9a9aa5";
  ctx.font = "20px system-ui";
  ctx.textAlign = "left";
  for (let i = 0; i <= 4; i++) {
    const p = lo + ((hi - lo) * i) / 4;
    const yy = y(p);
    ctx.beginPath();
    ctx.moveTo(0, yy);
    ctx.lineTo(W - padR, yy);
    ctx.stroke();
    ctx.fillText(p.toFixed(1), W - padR + 6, yy + 7);
  }

  const n = candles.length;
  const slot = (W - padR) / n;
  const bodyW = Math.max(4, slot * 0.62);
  const visible = Math.max(4, Math.floor(n * Math.min(1, Math.max(0.05, progress))));
  const ema: number[] = [];
  for (let i = 0; i < n; i++) {
    const k = 2 / (9 + 1);
    ema.push(i === 0 ? candles[i].c : candles[i].c * k + ema[i - 1] * (1 - k));
  }
  for (let i = 0; i < visible; i++) {
    const c = candles[i];
    const x = i * slot + slot / 2;
    const up = c.c >= c.o;
    const col = up ? "#26a69a" : "#ef5350";
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y(c.h));
    ctx.lineTo(x, y(c.l));
    ctx.stroke();
    const top = y(Math.max(c.o, c.c));
    const hgt = Math.max(2, Math.abs(y(c.o) - y(c.c)));
    ctx.fillRect(x - bodyW / 2, top, bodyW, hgt);
    // Volume.
    const vh = (c.v / 100) * volH;
    ctx.globalAlpha = 0.45;
    ctx.fillRect(x - bodyW / 2, 8 + priceH + 10 + (volH - vh), bodyW, vh);
    ctx.globalAlpha = 1;
    // EMA 9.
    if (i > 0) {
      ctx.strokeStyle = "#d4af37";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo((i - 1) * slot + slot / 2, y(ema[i - 1]));
      ctx.lineTo(x, y(ema[i]));
      ctx.stroke();
    }
  }

  // Entry / SL / TP dashed lines with price labels.
  if (plan && showPlan) {
    const lines: { p: number; label: string; col: string }[] = [
      { col: "#d4af37", label: `Entry ${plan.entry}`, p: plan.entry },
      { col: "#ef5350", label: `SL ${plan.sl}`, p: plan.sl },
      { col: "#26a69a", label: `TP ${plan.tp}`, p: plan.tp },
    ];
    for (const ln of lines) {
      ctx.strokeStyle = ln.col;
      ctx.setLineDash([8, 6]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, y(ln.p));
      ctx.lineTo(W - padR, y(ln.p));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = ln.col;
      ctx.fillRect(W - padR, y(ln.p) - 13, padR, 26);
      ctx.fillStyle = "#0b0b0e";
      ctx.font = "bold 17px system-ui";
      ctx.fillText(ln.label, W - padR + 4, y(ln.p) + 6);
    }
    // Current price label.
    const cy = y(plan.current);
    ctx.fillStyle = "#e8e8ec";
    ctx.fillRect(W - padR, cy - 13, padR, 26);
    ctx.fillStyle = "#0b0b0e";
    ctx.fillText(String(plan.current), W - padR + 4, cy + 6);
  }

  // Time axis (hours, H1) — small, like a real chart.
  ctx.fillStyle = "#9a9aa5";
  ctx.font = "18px system-ui";
  ctx.textAlign = "center";
  for (let i = 0; i < 5; i++) {
    const idx = Math.floor((i * (n - 1)) / 4);
    const hour = (8 + idx) % 24;
    ctx.fillText(`${String(hour).padStart(2, "0")}:00`, idx * slot + slot / 2, H - 34);
  }
  ctx.textAlign = "right";
  ctx.fillText("H1", W - padR - 8, H - 34);
}

export interface PreviewStudioOptions {
  pair: string;
  script: string;
  topicName: string;
  isTradeType: boolean;
  plan: TradePlan;
  durationSec: number;
  voiceId: string;
  chartSpeed: number;
  simulatedData: boolean;
  onChartSpeedChange: (speed: number) => void;
  onSeek?: (t: number) => void;
}

/** Build word timings for the PREVIEW only (even split is preview-only;
 *  the real render uses faster-whisper timestamps from finished TTS audio). */
function previewWordTimings(script: string, durationSec: number): TimedWord[] {
  const words = script.split(/\s+/).filter(Boolean);
  const per = durationSec / Math.max(1, words.length);
  return words.map((word, i) => ({ end: (i + 1) * per, start: i * per, word }));
}

export function createPreviewStudio(opts: PreviewStudioOptions): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "preview-studio";
  const phrases = splitIntoPhrases(opts.script);
  const cues: CaptionCue[] = alignWordsToCaptions(previewWordTimings(opts.script, opts.durationSec));
  const [warn1, warn2] = formatRiskWarning();

  wrap.innerHTML = `
    <div class="phone">
      <div class="phone-top"><span>${opts.pair} · H1</span><span class="sim-flag">${opts.simulatedData ? "Dữ liệu mô phỏng" : "Dữ liệu thật"}</span></div>
      <canvas class="phone-chart" width="540" height="760"></canvas>
      <div class="phone-overlay">
        <div class="phone-topic">${opts.topicName}</div>
        <div class="phone-caption" aria-live="polite"></div>
        <div class="phone-risk">${warn1}<br/>${warn2}</div>
      </div>
    </div>
    <button type="button" class="btn btn-gold play-btn">▶ Phát xem trước</button>
    <div class="preview-controls">
      <label>Tốc độ biểu đồ
        <select class="speed-select">
          <option value="1" ${opts.chartSpeed === 1 ? "selected" : ""}>1x</option>
          <option value="1.5" ${opts.chartSpeed === 1.5 ? "selected" : ""}>1.5x</option>
          <option value="2" ${opts.chartSpeed === 2 ? "selected" : ""}>2x</option>
        </select>
      </label>
      <span class="muted small">Giọng: ${voiceById(opts.voiceId).name} · ${phrases.length} cụm phụ đề</span>
    </div>
    <div class="timeline-slot"></div>`;

  const canvas = wrap.querySelector<HTMLCanvasElement>(".phone-chart");
  const captionEl = wrap.querySelector<HTMLElement>(".phone-caption");
  const playBtn = wrap.querySelector<HTMLButtonElement>(".play-btn");
  const timeline = createTimeline(opts.durationSec, 118, true, opts.onSeek);
  wrap.querySelector(".timeline-slot")?.appendChild(timeline);

  const candles = generateCandles(opts.plan, 42, opts.pair);
  let raf = 0;
  let playing = false;
  let startAt = 0;
  let elapsedBase = 0;

  const renderFrame = (t: number) => {
    if (!canvas || !captionEl) return;
    const chartProgress = Math.min(1, (t / opts.durationSec) * opts.chartSpeed * 0.6 + 0.15);
    drawChart(canvas, candles, opts.isTradeType ? opts.plan : null, chartProgress, opts.isTradeType);
    const cue = captionCueAt(cues, t);
    const active = activeWordAt(cue, t);
    if (cue) {
      const lines = splitCaptionLines(cue.text);
      captionEl.innerHTML = lines
        .map((line) =>
          line
            .split(" ")
            .map((w) => (w === active ? `<span class="word-active">${w}</span>` : `<span>${w}</span>`))
            .join(" "),
        )
        .join("<br/>");
    } else {
      captionEl.textContent = "";
    }
    setTimelineProgress(timeline, t, opts.durationSec);
  };

  const stop = () => {
    playing = false;
    cancelAnimationFrame(raf);
    stopPreviewSpeech();
    if (playBtn) playBtn.textContent = "▶ Phát xem trước";
  };

  playBtn?.addEventListener("click", () => {
    if (playing) {
      stop();
      return;
    }
    playing = true;
    if (playBtn) playBtn.textContent = "⏸ Dừng";
    startAt = performance.now();
    elapsedBase = 0;
    // Preview voice: Web Speech (simulated). Real app uses local TTS audio.
    speakPreview(opts.script);
    const tick = (now: number) => {
      const t = elapsedBase + (now - startAt) / 1000;
      if (t >= opts.durationSec) {
        renderFrame(opts.durationSec);
        stop();
        return;
      }
      renderFrame(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  });

  wrap.querySelector(".speed-select")?.addEventListener("change", (e) => {
    opts.onChartSpeedChange(Number((e.target as HTMLSelectElement).value));
  });

  renderFrame(0.6);
  return wrap;
}
