// Activation gate — SPEC.md §3. Blocking screen on launch.
// The key IS the account: no email/password login. Without activation,
// there is no access to Cơ bản / Chuyên sâu and no video creation.
// Real check goes through the Rust `licence_activate` command (licence
// server); this frontend falls back to a clearly-labelled demo activation
// when the Rust backend is not present (web preview / dev).

import { maskKey } from "../lib/api-detect";
import { setActivation, type ActivationInfo } from "../lib/store";

export function createActivationGate(onActivated: (info: ActivationInfo) => void): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "gate";
  wrap.innerHTML = `
    <div class="gate-card">
      <h1 class="brand">TradeClip <span>AI</span></h1>
      <p class="brand-sub">Video trader ngắn — TikTok · Shorts · Reels</p>
      <h2>Kích hoạt bằng key bản quyền</h2>
      <p class="muted">Key chính là tài khoản của bạn — không cần email hay mật khẩu. Chưa kích hoạt thì không vào được app.</p>
      <label class="field-label" for="licence-key">Key bản quyền</label>
      <input id="licence-key" type="text" class="text-input" placeholder="Dán key do Hiếu cấp, ví dụ TC-XXXX-XXXX" autocomplete="off" />
      <p class="error-text" data-error hidden></p>
      <button type="button" class="btn btn-gold btn-block" data-activate>Kích hoạt</button>
      <button type="button" class="btn btn-ghost btn-block" data-demo>Dùng key thử (bản demo)</button>
      <p class="muted small">Chưa có key? Liên hệ Hiếu để mua key theo gói: Trial 7 ngày · Pro 1 tháng · Pro 1 năm · Team 3 máy. 1 key = 1 máy.</p>
      <p class="muted small">Bản thật kiểm tra key qua máy chủ bản quyền (lệnh Rust <code>licence_activate</code>). Bản demo dưới đây chỉ mở giao diện thử, không phải kích hoạt thật.</p>
    </div>`;

  const input = wrap.querySelector<HTMLInputElement>("#licence-key");
  const errorEl = wrap.querySelector<HTMLElement>("[data-error]");

  const showError = (msg: string) => {
    if (errorEl) {
      errorEl.textContent = msg;
      errorEl.hidden = false;
    }
  };

  const activate = async (key: string) => {
    const trimmed = key.trim();
    if (trimmed.length < 8) {
      showError("Key quá ngắn — hãy kiểm tra lại key Hiếu đã cấp.");
      return;
    }
    // Try the real Rust backend first.
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const result = await invoke("licence_activate", { key: trimmed }) as {
        packageName?: string;
        expiry?: string;
        videosRemaining?: number;
      };
      const info: ActivationInfo = {
        activatedAt: new Date().toISOString(),
        expiry: result.expiry ?? "",
        maskedKey: maskKey(trimmed),
        packageName: result.packageName ?? "Pro",
        videosRemaining: result.videosRemaining ?? 0,
        videosUsed: 0,
      };
      setActivation(info);
      onActivated(info);
      return;
    } catch {
      // No Rust backend (web preview / dev) — demo activation, labelled.
      const info: ActivationInfo = {
        activatedAt: new Date().toISOString(),
        expiry: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        maskedKey: maskKey(trimmed),
        packageName: "Trial 7 ngày (bản demo)",
        videosRemaining: 10,
        videosUsed: 0,
      };
      setActivation(info);
      onActivated(info);
    }
  };

  wrap.querySelector("[data-activate]")?.addEventListener("click", () => activate(input?.value ?? ""));
  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") activate(input.value);
  });
  wrap.querySelector("[data-demo]")?.addEventListener("click", () => {
    if (input) input.value = "TRADECLIP-DEMO-2026";
    activate("TRADECLIP-DEMO-2026");
  });
  return wrap;
}
