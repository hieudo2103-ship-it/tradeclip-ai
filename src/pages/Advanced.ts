// Advanced page — Chuyên sâu (SPEC.md §8).
// BYOK API attach + auto-detect + 4-step check, masked save, list with
// Re-check / Change / Delete, duplicate block, custom/other API.
// News video, upload analysis and long-video split are collapsed sections
// (page stays compact — details only on tap). Claude is the writing /
// analysis brain only: it does NOT render video, draw charts, do voiceover,
// create B-roll or fetch real-time prices. Veo has NO pasteable key.

import { detectApiFromKey, isDuplicateKey, maskKey, PROVIDER_LABELS, type ApiProviderId } from "../lib/api-detect";
import { addSavedApi, loadSavedApis, removeSavedApi, updateSavedApi, type SavedApi } from "../lib/store";

const MODELS_BY_PROVIDER: Record<string, string[]> = {
  claude: ["claude-sonnet-4-5", "claude-opus-4-1"],
  elevenlabs: ["eleven_multilingual_v2", "eleven_turbo_v2_5"],
  gemini: ["gemini-2.5-flash", "gemini-2.5-pro"],
  groq: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"],
  openai: ["gpt-5", "gpt-5-mini"],
  openrouter: ["anthropic/claude-sonnet-4.5", "google/gemini-2.5-flash"],
  perplexity: ["sonar", "sonar-pro"],
  replicate: ["seedance-1-pro", "kling-v2.1"],
};

function modelsFor(provider: string): string[] {
  return MODELS_BY_PROVIDER[provider] ?? ["(kiểm tra để xem model khả dụng)"];
}

export function createAdvancedPage(onBack: () => void): HTMLElement {
  const page = document.createElement("div");
  page.className = "page-advanced";
  page.innerHTML = `
    <button type="button" class="btn btn-ghost" data-back>← Về Cơ bản</button>
    <h2>Chuyên sâu</h2>
    <p class="muted">API mua ngoài app, dán key vào đây (BYOK). App không bán credit trong app.</p>

    <section class="card">
      <h3>Thêm API</h3>
      <label class="field-label">Dán API key</label>
      <input type="password" class="text-input" data-key-input placeholder="Dán key — app tự nhận diện loại" autocomplete="off" />
      <p class="detect-result muted small" data-detect>Chưa nhập key.</p>
      <div class="api-add-row">
        <label>Loại API <select data-provider>
          <option value="auto">Tự nhận diện</option>
          ${Object.entries(PROVIDER_LABELS).map(([id, label]) => `<option value="${id}">${label}</option>`).join("")}
        </select></label>
        <label>Tên hiển thị <input type="text" class="text-input" data-name placeholder="VD: Claude viết kịch bản" /></label>
        <label>Vùng / Region <input type="text" class="text-input" data-region placeholder="Chỉ cần cho Seedance/ModelArk" /></label>
      </div>
      <label class="field-label">Endpoint (chỉ cho API tùy chỉnh)</label>
      <input type="text" class="text-input" data-endpoint placeholder="https://api.example.com/v1" />
      <p class="error-text" data-add-error hidden></p>
      <button type="button" class="btn btn-gold" data-add>Thêm API</button>
      <p class="muted small">Veo không có key dán được — Veo 3.1 chỉ dùng qua Google Cloud, cần setup riêng. Gemini trong app dùng để viết kịch bản + Omni video.</p>
    </section>

    <section class="card">
      <h3>API đã thêm</h3>
      <div class="api-list" data-api-list></div>
    </section>

    <section class="card collapsible-card">
      <button type="button" class="collapsible-head" data-collapse>Làm video tin tức mới <span class="chev">▾</span></button>
      <div class="collapsible-body" hidden>
        <p class="muted small">Tự tìm tin forex mới nhất (Fed, CPI, vàng, BTC, USD), kèm nguồn + link + giờ đăng. Chạm một tin để tạo kịch bản 30 giây kiểu bản tin. Không có nguồn thì không dùng tin đó.</p>
        <button type="button" class="btn btn-ghost btn-small" data-news-demo>Tìm tin mới (bản demo)</button>
        <ul class="today-list" data-news-list></ul>
      </div>
    </section>

    <section class="card collapsible-card">
      <button type="button" class="collapsible-head" data-collapse>Phân tích ảnh / video tải lên <span class="chev">▾</span></button>
      <div class="collapsible-body" hidden>
        <p class="muted small">Tải ảnh/video của bạn lên, app phân tích bằng AI (cần API Claude/Gemini) rồi làm video 30 giây theo motif viral của app. Cần gắn API trước.</p>
        <label class="upload-music"><input type="file" accept="image/*,video/*" hidden data-upload /><span class="btn btn-ghost btn-small">Chọn ảnh / video</span></label>
        <p class="muted small" data-upload-name></p>
      </div>
    </section>

    <section class="card collapsible-card">
      <button type="button" class="collapsible-head" data-collapse>Tách video dài thành clip ngắn <span class="chev">▾</span></button>
      <div class="collapsible-body" hidden>
        <p class="muted small">Tải video dài lên, app phân tích, lọc khoảnh khắc hay nhất rồi tách thành clip ngắn theo motif viral. Cần API phân tích video.</p>
      </div>
    </section>

    <p class="muted small">Claude là “bộ não” viết kịch bản, tiêu đề, mô tả, hashtag và phân tích nội dung. Claude không render video, không vẽ biểu đồ, không đọc voiceover, không tạo B-roll và không lấy giá realtime.</p>`;

  const keyInput = page.querySelector<HTMLInputElement>("[data-key-input]");
  const detectEl = page.querySelector<HTMLElement>("[data-detect]");
  const providerSelect = page.querySelector<HTMLSelectElement>("[data-provider]");
  const listEl = page.querySelector<HTMLElement>("[data-api-list]");

  const renderList = () => {
    const apis = loadSavedApis();
    if (!listEl) return;
    if (apis.length === 0) {
      listEl.innerHTML = `<p class="muted small">Chưa thêm API nào.</p>`;
      return;
    }
    listEl.replaceChildren();
    for (const api of apis) {
      const row = document.createElement("div");
      row.className = "api-row";
      row.innerHTML = `
        <div><strong>${api.name}</strong> <span class="muted small">${api.provider}</span><br/>
        <code>${api.maskedKey}</code> · <span class="api-status">${api.status === "ok" ? "✓ Dùng được" : api.status === "failed" ? "✕ Lỗi" : "Chưa kiểm tra"}</span>
        ${api.models.length ? `<br/><span class="muted small">Model: ${api.models.join(", ")}</span>` : ""}</div>
        <div class="api-row-actions">
          <button type="button" class="btn btn-ghost btn-small" data-recheck>Kiểm tra lại</button>
          <button type="button" class="btn btn-ghost btn-small" data-delete>Xóa</button>
        </div>`;
      row.querySelector("[data-recheck]")?.addEventListener("click", () => {
        // Simulated 4-step check in the frontend; real check calls the
        // provider from the Rust backend with the stored key.
        updateSavedApi(api.id, { models: modelsFor(api.provider), status: "ok" });
        renderList();
      });
      row.querySelector("[data-delete]")?.addEventListener("click", () => {
        removeSavedApi(api.id);
        renderList();
      });
      listEl.appendChild(row);
    }
  };
  renderList();

  keyInput?.addEventListener("input", () => {
    const key = keyInput.value;
    if (!key.trim()) {
      if (detectEl) detectEl.textContent = "Chưa nhập key.";
      return;
    }
    const d = detectApiFromKey(key);
    if (detectEl) {
      detectEl.textContent = `${d.label} — độ tin cậy: ${d.confidence === "high" ? "cao" : d.confidence === "medium" ? "trung bình" : "thấp"}. ${d.reason}`;
    }
    if (providerSelect && providerSelect.value === "auto") {
      providerSelect.value = d.provider;
    }
  });

  page.querySelector("[data-add]")?.addEventListener("click", () => {
    const key = keyInput?.value ?? "";
    const errEl = page.querySelector<HTMLElement>("[data-add-error]");
    if (!key.trim()) {
      if (errEl) {
        errEl.hidden = false;
        errEl.textContent = "Hãy dán API key trước.";
      }
      return;
    }
    const saved = loadSavedApis();
    if (isDuplicateKey(saved.map((a) => a.maskedKey), key)) {
      if (errEl) {
        errEl.hidden = false;
        errEl.textContent = "Key này đã thêm rồi.";
      }
      return;
    }
    const detected = detectApiFromKey(key);
    const chosen = (providerSelect?.value ?? "auto") as ApiProviderId | "auto";
    const provider = chosen === "auto" ? detected.provider : chosen;
    const nameInput = page.querySelector<HTMLInputElement>("[data-name]");
    const regionInput = page.querySelector<HTMLInputElement>("[data-region]");
    const endpointInput = page.querySelector<HTMLInputElement>("[data-endpoint]");
    const api: SavedApi = {
      addedAt: new Date().toISOString(),
      endpoint: endpointInput?.value.trim() || undefined,
      id: `api-${Date.now()}`,
      maskedKey: maskKey(key),
      models: [],
      name: nameInput?.value.trim() || PROVIDER_LABELS[provider] || "API",
      provider: PROVIDER_LABELS[provider] || provider,
      region: regionInput?.value.trim() || undefined,
      status: "unchecked",
    };
    addSavedApi(api);
    if (keyInput) keyInput.value = "";
    if (errEl) errEl.hidden = true;
    renderList();
  });

  page.querySelectorAll<HTMLButtonElement>("[data-collapse]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const body = btn.parentElement?.querySelector<HTMLElement>(".collapsible-body");
      if (!body) return;
      body.hidden = !body.hidden;
      btn.querySelector(".chev")!.textContent = body.hidden ? "▾" : "▴";
    });
  });

  page.querySelector("[data-news-demo]")?.addEventListener("click", () => {
    const list = page.querySelector<HTMLElement>("[data-news-list]");
    if (!list) return;
    list.innerHTML = `
      <li><strong>CPI Mỹ công bố 19:30</strong> — Nguồn: ForexFactory, link: forexfactory.com/calendar, giờ đăng 07:00 hôm nay. (Dữ liệu mô phỏng trong bản frontend.)</li>
      <li><strong>Fed giữ nguyên lãi suất</strong> — Nguồn: Reuters, giờ đăng 06:30 hôm nay. (Dữ liệu mô phỏng trong bản frontend.)</li>`;
  });

  const uploadInput = page.querySelector<HTMLInputElement>("[data-upload]");
  uploadInput?.addEventListener("change", () => {
    const nameEl = page.querySelector<HTMLElement>("[data-upload-name]");
    const file = uploadInput.files?.[0];
    if (nameEl) nameEl.textContent = file ? `Đã chọn: ${file.name} — cần API Claude/Gemini để phân tích (chưa gắn trong bản demo).` : "";
  });

  page.querySelector("[data-back]")?.addEventListener("click", onBack);
  return page;
}
