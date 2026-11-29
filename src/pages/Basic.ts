// Basic page — Cơ bản (offline core), 3 steps (SPEC.md §1.2).
// Step 1 Topic: one compact row (pair + topic + length popups), trade plan
// behind one small shield icon, "Hôm nay có gì mới" + script behind Xem thêm.
// Step 2 Preview & Sound: phone preview left, voice/music setup right,
// single Play button under the video. Step 3 Export: 1080x1920 MP4.

import { getScriptVariants, todayISO } from "../lib/seed";
import { loadSettings, saveSettings, type ActivationInfo, type AppSettings } from "../lib/store";
import { DEFAULT_TRADE_PLAN, validateTradePlan, type TradePlan } from "../lib/trade-plan";
import { createMusicPicker, musicById } from "../components/MusicPicker";
import { createPreviewStudio } from "../components/PreviewStudio";
import { createTopicPicker, createScriptSection, createTodaySection, lengthSeconds, videoTypeById, type TopicPickerState } from "../components/TopicPicker";
import { createTradePlanIcon } from "../components/TradePlanIcon";
import { createVoicePicker, voiceById } from "../components/VoicePicker";

export interface BasicPageContext {
  activation: ActivationInfo;
  plan: TradePlan;
  onPlanChange: (plan: TradePlan) => void;
  onSwitchToAdvanced: () => void;
}

const HASHTAGS = "#tradeclip #forex #xauusd #trading #vang #tintucforex #hocdautu";

export function buildCaptionText(pair: string, hook: string, script: string, lesson: string, cta: string): string {
  return `${hook}\n\n${script}\n\nBài học: ${lesson}\n\n${cta}\n\n${HASHTAGS.replace("#xauusd", `#${pair.toLowerCase()}`)}\n\nCảnh báo rủi ro: Giao dịch có rủi ro, có thể mất vốn. Đây không phải lời khuyên đầu tư.`;
}

export function createBasicPage(ctx: BasicPageContext): HTMLElement {
  const settings: AppSettings = loadSettings();
  let plan: TradePlan = { ...ctx.plan };
  const page = document.createElement("div");
  page.className = "page-basic";

  const topicState: TopicPickerState = {
    length: settings.length,
    pair: settings.pair,
    topicId: settings.topicId,
  };

  const variants = () => getScriptVariants(ctx.activation.maskedKey, todayISO(), topicState.pair);
  const topic = () => videoTypeById(topicState.topicId);
  const scriptText = () => `${variants().hook} ${topic().script} ${variants().lesson} ${variants().cta}`;
  const duration = () => lengthSeconds(topicState.length, topicState.topicId);

  page.innerHTML = `
    <section class="step"><h2><span class="step-num">1</span> Chủ đề</h2>
      <div class="topic-slot"></div>
      <div class="step1-extra"></div>
      <div class="today-slot"></div>
      <div class="script-slot"></div>
    </section>
    <section class="step"><h2><span class="step-num">2</span> Xem trước &amp; Âm thanh</h2>
      <div class="preview-grid">
        <div class="preview-slot"></div>
        <div class="sound-side"></div>
      </div>
    </section>
    <section class="step"><h2><span class="step-num">3</span> Xuất video</h2>
      <div class="export-box">
        <label class="field-label">Nền tảng</label>
        <div class="platform-row">
          <button type="button" class="platform-btn active" data-platform="TikTok">TikTok</button>
          <button type="button" class="platform-btn" data-platform="YouTube Shorts">YouTube Shorts</button>
          <button type="button" class="platform-btn" data-platform="Facebook Reels">Facebook Reels</button>
        </div>
        <p class="export-meta"></p>
        <p class="error-text export-error" hidden></p>
        <p class="export-note" hidden></p>
        <div class="export-actions">
          <button type="button" class="btn btn-gold" data-export>Xuất video 1080×1920 MP4</button>
          <button type="button" class="btn btn-ghost" data-copy>Sao chép caption + hashtag</button>
        </div>
        <p class="muted small">Mã biến thể: <strong data-variant></strong> · Giọng: <span data-voice></span> · Nhạc: <span data-music></span></p>
      </div>
    </section>
    <p class="advanced-link"><button type="button" class="btn btn-ghost" data-advanced>Chuyên sâu — API, tin tức, phân tích video →</button></p>`;

  const persistSettings = () => saveSettings(settings);

  // --- Step 1 ---
  const topicSlot = page.querySelector<HTMLElement>(".topic-slot");
  const rebuildStep1Extras = () => {
    const extra = page.querySelector<HTMLElement>(".step1-extra");
    if (extra) {
      extra.replaceChildren(createTradePlanIcon(plan, topic().isTrade, (next) => {
        plan = next;
        ctx.onPlanChange(next);
        rebuildStep1Extras();
        rebuildPreview();
        refreshExport();
      }));
    }
    const scriptSlot = page.querySelector<HTMLElement>(".script-slot");
    if (scriptSlot) {
      scriptSlot.replaceChildren(createScriptSection(scriptText(), variants().variantCode, todayISO()));
      scriptSlot.querySelector("[data-action='reshuffle']")?.addEventListener("click", () => {
        // "Đổi kịch bản khác": re-seed with the next day-offset variant.
        const v = getScriptVariants(`${ctx.activation.maskedKey}-alt`, todayISO(), topicState.pair);
        const text = page.querySelector(".script-text");
        if (text) text.textContent = `${v.hook} ${topic().script} ${v.lesson} ${v.cta}`;
        rebuildPreview();
      });
    }
  };
  if (topicSlot) {
    topicSlot.appendChild(createTopicPicker(topicState, (next) => {
      Object.assign(topicState, next);
      settings.pair = next.pair;
      settings.topicId = next.topicId;
      settings.length = next.length;
      plan = { ...plan, pair: next.pair };
      persistSettings();
      rebuildStep1Extras();
      rebuildPreview();
      refreshExport();
    }));
  }
  const todaySlot = page.querySelector<HTMLElement>(".today-slot");
  todaySlot?.appendChild(createTodaySection());
  rebuildStep1Extras();

  // --- Step 2 ---
  const previewSlot = page.querySelector<HTMLElement>(".preview-slot");
  const soundSide = page.querySelector<HTMLElement>(".sound-side");
  const rebuildPreview = () => {
    if (!previewSlot || !soundSide) return;
    previewSlot.replaceChildren(createPreviewStudio({
      chartSpeed: settings.chartSpeed,
      durationSec: duration(),
      isTradeType: topic().isTrade,
      onChartSpeedChange: (speed) => {
        settings.chartSpeed = speed;
        persistSettings();
      },
      pair: topicState.pair,
      plan,
      script: scriptText(),
      simulatedData: true,
      topicName: topic().name,
      voiceId: settings.voiceId,
    }));
    soundSide.replaceChildren(
      createVoicePicker(settings.voiceId, (voiceId) => {
        settings.voiceId = voiceId;
        persistSettings();
        rebuildPreview();
        refreshExport();
      }),
      createMusicPicker(
        {
          beatSyncEnabled: settings.beatSyncEnabled,
          customMusicName: settings.customMusicName,
          musicId: settings.musicId,
          volume: settings.musicVolume,
        },
        (next) => {
          settings.musicId = next.musicId;
          settings.musicVolume = next.volume;
          settings.beatSyncEnabled = next.beatSyncEnabled;
          settings.customMusicName = next.customMusicName;
          persistSettings();
          refreshExport();
        },
      ),
    );
  };
  rebuildPreview();

  // --- Step 3 ---
  let platform = "TikTok";
  const refreshExport = () => {
    const validation = validateTradePlan(plan, { isTradeType: topic().isTrade });
    const meta = page.querySelector<HTMLElement>(".export-meta");
    if (meta) {
      meta.textContent = `Độ dài ${duration()} giây · 1080×1920 (9:16) · ${platform} · RR 1:${validation.risk.rr} · Rủi ro $${validation.risk.riskUsd} (${validation.risk.realRiskPct}% vốn) · Mục tiêu $${validation.risk.targetUsd}`;
    }
    const errEl = page.querySelector<HTMLElement>(".export-error");
    const exportBtn = page.querySelector<HTMLButtonElement>("[data-export]");
    if (errEl && exportBtn) {
      if (!validation.valid) {
        errEl.hidden = false;
        errEl.textContent = `Không thể xuất: ${validation.errors.join(" ")} Mở “Kế hoạch” ở Bước 1 để sửa.`;
        exportBtn.disabled = true;
      } else {
        errEl.hidden = true;
        exportBtn.disabled = false;
      }
    }
    const variantEl = page.querySelector("[data-variant]");
    if (variantEl) variantEl.textContent = variants().variantCode;
    const voiceEl = page.querySelector("[data-voice]");
    if (voiceEl) voiceEl.textContent = voiceById(settings.voiceId).name;
    const musicEl = page.querySelector("[data-music]");
    if (musicEl) musicEl.textContent = settings.musicId === "custom" ? settings.customMusicName : musicById(settings.musicId).name;
  };
  refreshExport();

  page.querySelectorAll<HTMLButtonElement>(".platform-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      platform = btn.dataset.platform ?? "TikTok";
      page.querySelectorAll(".platform-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      refreshExport();
    });
  });

  page.querySelector("[data-copy]")?.addEventListener("click", async () => {
    const v = variants();
    const text = buildCaptionText(topicState.pair, v.hook, topic().script, v.lesson, v.cta);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard unavailable — show the text instead.
      const note = page.querySelector<HTMLElement>(".export-note");
      if (note) {
        note.hidden = false;
        note.textContent = text;
      }
      return;
    }
    const note = page.querySelector<HTMLElement>(".export-note");
    if (note) {
      note.hidden = false;
      note.textContent = "Đã sao chép caption + hashtag.";
    }
  });

  page.querySelector("[data-export]")?.addEventListener("click", async () => {
    const validation = validateTradePlan(plan, { isTradeType: topic().isTrade });
    const note = page.querySelector<HTMLElement>(".export-note");
    const btn = page.querySelector<HTMLButtonElement>("[data-export]");
    if (!note) return;
    note.hidden = false;
    if (!validation.valid) {
      note.textContent = `Không thể xuất: ${validation.errors.join(" ")}`;
      return;
    }
    if (btn) btn.disabled = true;
    try {
      // Tauri invoke is only available inside the desktop app; in a plain
      // browser dev preview the export honestly reports that instead of
      // pretending a video was made.
      const { invoke } = await import("@tauri-apps/api/core");
      const dur = duration();
      const v = variants();
      const t = topic();
      // 1) Voiceover first (audio-first, CapCut-style): the finished TTS
      // audio is made before captions/render, so captions can be aligned
      // to real word timing instead of pre-calculated time.
      let audioPath: string | undefined;
      note.textContent = "Đang tạo giọng đọc (TTS offline)…";
      try {
        const tts = (await invoke("tts_synthesize", {
          engine: "vieneu",
          speed: 1,
          text: scriptText(),
          voice: settings.voiceId,
        })) as { audio_path?: string; timestamps?: unknown; timestamps_note?: string };
        audioPath = tts.audio_path;
        if (!tts.timestamps && tts.timestamps_note) {
          note.textContent = `Giọng đọc xong. ${tts.timestamps_note} — phụ đề tạm chia theo độ dài đoạn.`;
        }
      } catch (ttsErr) {
        // No TTS model yet (or engine unavailable): render the video
        // silent rather than inventing a voice, and say so plainly.
        note.textContent =
          `Không tạo được giọng đọc (${String(ttsErr)}). Video sẽ xuất không tiếng — ` +
          `chạy scripts/download-models để tải model VieNeu/Korva rồi xuất lại.`;
      }
      // 2) Build the render project (same contract as python/render.py).
      // Caption segments share the duration in proportion to word count;
      // when faster-whisper timestamps exist, render.py aligns words
      // inside each segment to the real audio timing.
      const parts = [v.hook, t.script, v.lesson, v.cta].filter(Boolean);
      const words = parts.map((p) => p.split(/\s+/).filter(Boolean).length);
      const totalWords = words.reduce((a, b) => a + b, 0) || 1;
      let cursor = 0;
      const scriptSegments = parts.map((text, i) => {
        const start = cursor;
        cursor = i === parts.length - 1 ? dur : cursor + (dur * words[i]) / totalWords;
        return { end: Math.round(cursor * 100) / 100, start: Math.round(start * 100) / 100, text };
      });
      const project = {
        audio_path: audioPath,
        chart_speed: settings.chartSpeed,
        current: t.isTrade ? plan.current : null,
        date: todayISO(),
        duration_s: dur,
        entry: t.isTrade ? plan.entry : null,
        layout: t.layout,
        music_bpm: musicById(settings.musicId).bpm,
        pair: topicState.pair,
        script_segments: scriptSegments,
        seed: v.variantCode,
        simulated: true,
        sl: t.isTrade ? plan.sl : null,
        topic: t.name,
        tp: t.isTrade ? plan.tp : null,
      };
      // 3) Render 1080x1920 MP4 via Rust -> python/render.py + FFmpeg.
      note.textContent = "Đang render video 1080×1920… (có thể mất 15–30 giây)";
      const rendered = (await invoke("render_video", {
        project_json: JSON.stringify(project),
      })) as { video_path?: string; duration_s?: number };
      const path = rendered.video_path ?? "không rõ đường dẫn";
      note.textContent =
        `Đã xuất video: ${path} (${rendered.duration_s ?? dur}s, 1080×1920). ` +
        (audioPath ? "Đã có giọng đọc + hiệu ứng âm thanh." : "Video không tiếng (chưa có model TTS).");
    } catch (err) {
      note.textContent =
        `Chưa xuất được video: ${String(err)} — cần chạy trong app desktop ` +
        `(Tauri + Python + FFmpeg). Bản xem trước trên trình duyệt không render được file thật.`;
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  page.querySelector("[data-advanced]")?.addEventListener("click", () => ctx.onSwitchToAdvanced());

  return page;
}

export { DEFAULT_TRADE_PLAN };
