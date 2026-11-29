// Trade-plan icon — one small shield icon on the main page.
// Tap to show the full plan, tap again to hide. The full plan is NEVER
// shown on the main page by default (SPEC.md §1.2, memory 2026-11-28).

import {
  PRE_TRADE_CHECKLIST,
  computeRisk,
  invalidationRule,
  validateTradePlan,
  type TradePlan,
  type ValidationResult,
} from "../lib/trade-plan";

export function createTradePlanIcon(
  plan: TradePlan,
  isTradeType: boolean,
  onPlanChange: (next: TradePlan) => void,
): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "trade-plan-wrap";
  const validation: ValidationResult = validateTradePlan(plan, { isTradeType });
  const risk = computeRisk(plan);

  wrap.innerHTML = `
    <button type="button" class="shield-btn ${validation.valid ? "ok" : "bad"}" aria-label="Kế hoạch giao dịch" title="Kế hoạch giao dịch">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l8 3v6c0 5-3.5 9.5-8 11-4.5-1.5-8-6-8-11V5l8-3z"/><path d="M9 12l2 2 4-4"/></svg>
      <span>Kế hoạch</span>
      <span class="shield-state">${validation.valid ? "✓ Hợp lệ" : "✕ Lỗi"}</span>
    </button>
    <div class="trade-plan-panel" hidden>
      <h3>Kế hoạch giao dịch — ${plan.pair}</h3>
      <div class="plan-grid">
        <label>Hướng <select data-f="direction"><option value="long" ${plan.direction === "long" ? "selected" : ""}>Long</option><option value="short" ${plan.direction === "short" ? "selected" : ""}>Short</option></select></label>
        <label>Entry <input type="number" step="0.1" data-f="entry" value="${plan.entry}" /></label>
        <label>SL <input type="number" step="0.1" data-f="sl" value="${plan.sl}" /></label>
        <label>TP <input type="number" step="0.1" data-f="tp" value="${plan.tp}" /></label>
        <label>Giá hiện tại <input type="number" step="0.1" data-f="current" value="${plan.current}" /></label>
        <label>Vốn ($) <input type="number" step="100" data-f="capital" value="${plan.capital}" /></label>
        <label>% rủi ro / lệnh <input type="number" step="0.1" data-f="riskPct" value="${plan.riskPct}" /></label>
        <label>Lot <input type="number" step="0.01" data-f="lot" value="${plan.lot}" /></label>
      </div>
      <div class="plan-result">
        <p>RR: <strong>1:${risk.rr}</strong> · Khoảng SL: ${risk.slDistance} · Rủi ro: <strong>$${risk.riskUsd}</strong> (${risk.realRiskPct}% vốn) · Mục tiêu: <strong>$${risk.targetUsd}</strong></p>
        <p class="muted small">${invalidationRule(plan)}</p>
        ${validation.errors.map((e) => `<p class="error-text">✕ ${e}</p>`).join("")}
        ${validation.warnings.map((w) => `<p class="warn-text">! ${w}</p>`).join("")}
        ${validation.mode === "observe" ? `<p class="muted small">Chế độ quan sát — video này không cần Entry/SL/TP.</p>` : ""}
      </div>
      <details class="checklist"><summary>Checklist trước lệnh (8 mục)</summary>
        <ul>${PRE_TRADE_CHECKLIST.map((c) => `<li><label><input type="checkbox" /> ${c}</label></li>`).join("")}</ul>
      </details>
      <p class="muted small">Xuất video sẽ bị chặn nếu kế hoạch không hợp lệ.</p>
    </div>`;

  const btn = wrap.querySelector<HTMLButtonElement>(".shield-btn");
  const panel = wrap.querySelector<HTMLElement>(".trade-plan-panel");
  btn?.addEventListener("click", () => {
    if (panel) panel.hidden = !panel.hidden;
  });

  wrap.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-f]").forEach((input) => {
    input.addEventListener("change", () => {
      const field = input.dataset.f as keyof TradePlan;
      const next = { ...plan };
      if (field === "direction") {
        next.direction = input.value as "long" | "short";
      } else {
        (next as unknown as Record<string, number>)[field] = Number(input.value);
      }
      onPlanChange(next);
    });
  });

  return wrap;
}
