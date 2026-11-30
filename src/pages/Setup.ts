// First-run setup screen — "Cài đặt lần đầu".
//
// The "full" installer contains the app shell + the bundled ffmpeg.exe
// (~105 MB). Everything heavy is downloaded ONCE here, automatically,
// with progress — the user never installs Python / FFmpeg / models by
// hand:
//   * Python 3.12 embeddable + pip + the minimal package set
//     (onnxruntime, faster-whisper, VieNeu, Korva — ~130 MB download)
//   * VieNeu v3 Turbo voice, int8 + MOSS codec (~244 MB) — required
//   * faster-whisper base (~141 MB) — default-selected (real per-word
//     caption timestamps, CapCut-style)
//   * KorvaTTS (~382 MB) and VieNeu fp32 (~453 MB) — optional checkboxes
// FFmpeg is only downloaded here if the bundled ffmpeg.exe is missing
// (dev builds); on a normal install it is already present.
// Progress comes from the Rust `setup-progress` event.
// Web preview (no Rust backend): shows a note and lets the user skip —
// setup is a desktop-only feature.

type SetupStage = {
  id: string;
  label: string;
  required: boolean;
  bytes: number;
  done: boolean;
};

type SetupStatus = {
  needs_setup: boolean;
  remaining_download_bytes: number;
  stages: SetupStage[];
  models?: Record<string, { default_selected?: boolean }>;
};

type SetupProgress = {
  stage: string;
  label: string;
  file: string;
  done_bytes: number;
  total_bytes: number;
  percent: number;
  done: boolean;
};

function formatMb(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  const mb = bytes / 1048576;
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

export function createSetupPage(onDone: () => void): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "gate";
  wrap.innerHTML = `
    <div class="gate-card setup-card">
      <h1 class="brand">TradeClip <span>AI</span></h1>
      <p class="brand-sub">Cài đặt lần đầu — chỉ cần làm 1 lần</p>
      <h2>Chuẩn bị giọng đọc &amp; công cụ dựng video</h2>
      <p class="muted">App tự tải Python, thư viện, model giọng đọc VieNeu và model phụ đề. Bạn chỉ cần bấm <strong>Bắt đầu tải</strong> rồi chờ — không cần cài gì bằng tay.</p>
      <div data-status><p class="muted">Đang kiểm tra những gì còn thiếu…</p></div>
      <div data-progress hidden>
        <div class="setup-progress"><div class="setup-progress-fill" data-fill style="width: 0%"></div></div>
        <p class="muted small" data-progress-label></p>
      </div>
      <p class="error-text" data-error hidden></p>
      <div data-result hidden></div>
      <button type="button" class="btn btn-gold btn-block" data-start hidden>Bắt đầu tải</button>
      <button type="button" class="btn btn-ghost btn-block" data-skip>Để sau — vào app ngay</button>
      <p class="muted small">Để sau cũng được: khi nào cần đọc giọng hay dựng video, app sẽ báo thiếu và mở lại màn hình này. Model tải về lưu trên máy bạn, lần sau mở app không phải tải lại.</p>
    </div>`;

  const statusEl = wrap.querySelector<HTMLElement>("[data-status]");
  const progressEl = wrap.querySelector<HTMLElement>("[data-progress]");
  const fillEl = wrap.querySelector<HTMLElement>("[data-fill]");
  const progressLabel = wrap.querySelector<HTMLElement>("[data-progress-label]");
  const errorEl = wrap.querySelector<HTMLElement>("[data-error]");
  const resultEl = wrap.querySelector<HTMLElement>("[data-result]");
  const startBtn = wrap.querySelector<HTMLButtonElement>("[data-start]");
  const skipBtn = wrap.querySelector<HTMLButtonElement>("[data-skip]");

  let status: SetupStatus | null = null;
  let running = false;

  const showError = (msg: string) => {
    if (errorEl) {
      errorEl.textContent = msg;
      errorEl.hidden = false;
    }
  };

  const selectedStages = (): string[] => {
    const ids: string[] = [];
    wrap.querySelectorAll<HTMLInputElement>("[data-stage-check]").forEach((box) => {
      if (box.checked) ids.push(box.dataset.stageCheck ?? "");
    });
    return ids.filter(Boolean);
  };

  const renderStatus = () => {
    if (!statusEl || !status) return;
    const rows = status.stages
      .map((s) => {
        const optional = !s.required && s.id !== "whisper_base";
        const checked = s.done || s.required || s.id === "whisper_base";
        const note = s.done
          ? " — đã có sẵn"
          : s.bytes > 0
            ? ` — tải ${formatMb(s.bytes)}`
            : "";
        return `<label class="setup-stage">
          <input type="checkbox" data-stage-check="${s.id}" ${checked ? "checked" : ""} ${s.required || s.done ? "disabled" : ""} />
          <span>${s.done ? "✓" : "○"} ${s.label}${note}</span>
        </label>`;
      })
      .join("");
    statusEl.innerHTML = `
      <div class="setup-stages">${rows}</div>
      <p class="muted small">Tổng cần tải lần này: <strong>${formatMb(status.remaining_download_bytes)}</strong>${optionalHint()}</p>`;
    if (startBtn) startBtn.hidden = false;
  };

  const optionalHint = (): string => {
    if (!status) return "";
    const hasOptional = status.stages.some((s) => !s.required && s.id !== "whisper_base");
    return hasOptional
      ? " (có thể bỏ chọn giọng Korva / fp32 để tải nhẹ hơn, mở lại màn hình này để tải thêm sau)"
      : "";
  };

  const loadStatus = async () => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      status = (await invoke("setup_status")) as SetupStatus;
      if (!status.needs_setup) {
        // Nothing missing — nothing to do here.
        onDone();
        return;
      }
      renderStatus();
    } catch {
      // No Rust backend (web preview): setup is desktop-only.
      if (statusEl) {
        statusEl.innerHTML = `<p class="muted">Màn hình này chỉ có trên bản cài Windows. Bạn đang xem bản thử trên web nên không cần tải gì — bấm “Để sau” để vào app.</p>`;
      }
    }
  };

  const runSetup = async () => {
    if (running || !status) return;
    running = true;
    if (errorEl) errorEl.hidden = true;
    if (resultEl) resultEl.hidden = true;
    if (startBtn) startBtn.disabled = true;
    if (skipBtn) skipBtn.disabled = true;
    if (progressEl) progressEl.hidden = false;
    if (progressLabel) progressLabel.textContent = "Đang chuẩn bị…";
    let unlisten: (() => void) | null = null;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const { listen } = await import("@tauri-apps/api/event");
      unlisten = await listen<SetupProgress>("setup-progress", (event) => {
        const p = event.payload;
        if (fillEl) fillEl.style.width = `${Math.min(100, Math.max(0, p.percent))}%`;
        if (progressLabel) {
          progressLabel.textContent = p.done
            ? `Đã xong: ${p.label}`
            : `${p.label} — ${formatMb(p.done_bytes)} / ${formatMb(p.total_bytes)} (${p.percent.toFixed(0)}%)`;
        }
      });
      const result = (await invoke("setup_run", { stages: selectedStages() })) as {
        stages_done?: string[];
        bridge_check?: {
          engines?: { vienu?: { present?: boolean; precision?: string; codec_present?: boolean }; korva?: { present?: boolean } };
          whisper_model?: { present?: boolean };
        };
        status?: SetupStatus;
      };
      if (fillEl) fillEl.style.width = "100%";
      const bc = result.bridge_check;
      const lines: string[] = [];
      if (bc?.engines?.vienu) {
        lines.push(`Giọng VieNeu: ${bc.engines.vienu.present ? `đã sẵn sàng (${bc.engines.vienu.precision ?? "int8"})` : "chưa có"}${bc.engines.vienu.codec_present ? "" : " — thiếu codec"}`);
      }
      if (bc?.engines?.korva) {
        lines.push(`Giọng Korva: ${bc.engines.korva.present ? "đã sẵn sàng" : "chưa có (tải thêm sau nếu cần)"}`);
      }
      if (bc?.whisper_model) {
        lines.push(`Phụ đề theo giọng thật: ${bc.whisper_model.present ? "đã sẵn sàng" : "chưa có (phụ đề sẽ dùng mốc thời gian ước lượng)"}`);
      }
      if (resultEl) {
        resultEl.innerHTML = `
          <p><strong>Đã cài xong (${(result.stages_done ?? []).length} bước).</strong></p>
          ${lines.map((l) => `<p class="muted small">• ${l}</p>`).join("")}
          <button type="button" class="btn btn-gold btn-block" data-enter>Vào app</button>`;
        resultEl.hidden = false;
        resultEl.querySelector("[data-enter]")?.addEventListener("click", onDone);
      }
      if (startBtn) startBtn.hidden = true;
    } catch (e) {
      showError(`Cài đặt thất bại: ${e instanceof Error ? e.message : String(e)} — kiểm tra mạng rồi bấm “Bắt đầu tải” để thử lại (những gì tải xong rồi sẽ không tải lại).`);
      if (startBtn) startBtn.disabled = false;
    } finally {
      running = false;
      if (skipBtn) skipBtn.disabled = false;
      unlisten?.();
    }
  };

  startBtn?.addEventListener("click", runSetup);
  skipBtn?.addEventListener("click", onDone);

  void loadStatus();
  return wrap;
}
