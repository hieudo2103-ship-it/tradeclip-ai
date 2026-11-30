// TradeClip AI — frontend entry point.
// App shell: activation gate first, then the 3-step Basic flow with a
// Chuyên sâu (Advanced) page. Obsidian black + champagne gold, serif
// headings from the system serif stack (no external fonts).

import "./style.css";
import { createActivationGate } from "./pages/ActivationGate";
import { createAdvancedPage } from "./pages/Advanced";
import { createBasicPage } from "./pages/Basic";
import { createSetupPage } from "./pages/Setup";
import { clearActivation, getActivation, loadSavedApis, type ActivationInfo } from "./lib/store";
import { DEFAULT_TRADE_PLAN, type TradePlan } from "./lib/trade-plan";

const APP_VERSION = "0.1.0";

let plan: TradePlan = { ...DEFAULT_TRADE_PLAN };
let activation: ActivationInfo | null = getActivation();
let view: "basic" | "advanced" = "basic";

// First-run setup: checked once per app launch (desktop only). When the
// Rust backend reports something is still missing (Python runtime,
// packages, FFmpeg, voice models), the setup screen shows BEFORE the
// activation gate — a customer installs and can use the app right away,
// with no manual installs. Web preview has no backend and skips it.
let setupChecked = false;
let setupNeeded = false;
let setupForce = false;

async function checkSetup(): Promise<void> {
  if (setupChecked) return;
  setupChecked = true;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const status = (await invoke("setup_status")) as { needs_setup?: boolean };
    setupNeeded = !!status?.needs_setup;
  } catch {
    setupNeeded = false; // web preview / dev without the Rust backend
  }
}

function mount(): void {
  const root = document.querySelector<HTMLElement>("#app");
  if (!root) return;

  if (!setupChecked) {
    root.replaceChildren();
    const loading = document.createElement("div");
    loading.className = "gate";
    loading.innerHTML = `<div class="gate-card"><p class="muted">Đang kiểm tra cài đặt lần đầu…</p></div>`;
    root.appendChild(loading);
    void checkSetup().then(() => mount());
    return;
  }

  if (setupNeeded || setupForce) {
    root.replaceChildren();
    root.appendChild(
      createSetupPage(() => {
        setupNeeded = false;
        setupForce = false;
        mount();
      }),
    );
    return;
  }

  root.replaceChildren();

  if (!activation) {
    root.appendChild(
      createActivationGate((info) => {
        activation = info;
        mount();
      }),
    );
    return;
  }

  const shell = document.createElement("div");
  shell.className = "shell";
  shell.innerHTML = `
    <header class="app-header">
      <div class="brand-mini">TradeClip <span>AI</span></div>
      <nav class="tabs">
        <button type="button" class="tab ${view === "basic" ? "active" : ""}" data-tab="basic">Cơ bản</button>
        <button type="button" class="tab ${view === "advanced" ? "active" : ""}" data-tab="advanced">Chuyên sâu</button>
      </nav>
      <button type="button" class="account-icon" aria-label="Tài khoản" title="Tài khoản / Cập nhật">◉</button>
      <div class="account-popup" hidden></div>
    </header>
    <main class="app-main"></main>`;

  const main = shell.querySelector<HTMLElement>(".app-main");
  const renderView = () => {
    if (!main || !activation) return;
    main.replaceChildren();
    if (view === "basic") {
      main.appendChild(
        createBasicPage({
          activation,
          onPlanChange: (next) => {
            plan = next;
          },
          onSwitchToAdvanced: () => {
            view = "advanced";
            mount();
          },
          plan,
        }),
      );
    } else {
      main.appendChild(
        createAdvancedPage(() => {
          view = "basic";
          mount();
        }),
      );
    }
  };
  renderView();

  shell.querySelectorAll<HTMLButtonElement>(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      view = tab.dataset.tab === "advanced" ? "advanced" : "basic";
      mount();
    });
  });

  const accountBtn = shell.querySelector<HTMLButtonElement>(".account-icon");
  const accountPopup = shell.querySelector<HTMLElement>(".account-popup");
  accountBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!accountPopup || !activation) return;
    accountPopup.hidden = !accountPopup.hidden;
    if (accountPopup.hidden) return;
    const apis = loadSavedApis();
    accountPopup.innerHTML = `
      <h3>Tài khoản</h3>
      <p>Gói: <strong>${activation.packageName}</strong></p>
      <p>Hết hạn: ${activation.expiry || "—"}</p>
      <p>Video: đã dùng ${activation.videosUsed} · còn ${activation.videosRemaining}</p>
      <p>Key: <code>${activation.maskedKey}</code></p>
      <p>API đã lưu: ${apis.length}</p>
      <p>Phiên bản: ${APP_VERSION} · <button type="button" class="btn btn-ghost btn-small" data-check-update>Kiểm tra cập nhật</button> <span class="muted small" data-update-result></span></p>
      <div class="account-actions">
        <button type="button" class="btn btn-ghost btn-small" data-setup>Cài đặt lần đầu</button>
        <button type="button" class="btn btn-ghost btn-small" data-change-key>Đổi key</button>
        <button type="button" class="btn btn-ghost btn-small" data-logout>Đăng xuất</button>
      </div>`;
    accountPopup.querySelector("[data-check-update]")?.addEventListener("click", () => {
      const result = accountPopup.querySelector<HTMLElement>("[data-update-result]");
      if (result) result.textContent = "Bạn đang dùng bản mới nhất (kiểm tra qua version.json trên máy chủ — chưa có trong bản frontend).";
    });
    accountPopup.querySelector("[data-setup]")?.addEventListener("click", () => {
      setupForce = true;
      mount();
    });
    accountPopup.querySelector("[data-change-key]")?.addEventListener("click", () => {
      clearActivation();
      activation = null;
      mount();
    });
    accountPopup.querySelector("[data-logout]")?.addEventListener("click", () => {
      clearActivation();
      activation = null;
      mount();
    });
  });
  document.addEventListener("click", (e) => {
    if (accountPopup && !accountPopup.hidden && !(e.target as HTMLElement).closest(".account-popup, .account-icon")) {
      accountPopup.hidden = true;
    }
  });

  root.appendChild(shell);
}

mount();
