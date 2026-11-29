// Trade-plan validator — SPEC.md §4.
// Verified numbers (trial, 2026-11-28): XAUUSD long Entry 2650.0 /
// SL 2639.4 / TP 2671.2, current 2645.2, capital $2000, risk 1%,
// lot 0.02 → SL distance 10.6, risk $21.20, target $42.40, RR 1:2,
// real risk 1.06% after lot rounding (warning, not a block).

export type Direction = "long" | "short";

export interface TradePlan {
  pair: string;
  direction: Direction;
  entry: number;
  sl: number;
  tp: number;
  current: number;
  capital: number;
  /** % risk per trade, default 1. */
  riskPct: number;
  lot: number;
  atr?: number;
  spread?: number;
  entryTimeframe?: string;
  trendTimeframe?: string;
  session?: string;
}

export const DEFAULT_TRADE_PLAN: TradePlan = {
  atr: 8.4,
  capital: 2000,
  current: 2645.2,
  direction: "long",
  entry: 2650.0,
  entryTimeframe: "H1",
  lot: 0.02,
  pair: "XAUUSD",
  riskPct: 1,
  session: "London",
  sl: 2639.4,
  spread: 0.25,
  tp: 2671.2,
  trendTimeframe: "H4",
};

/** Contract size: $ value of a 1.0 price move per 1 lot. */
export const CONTRACT_SIZE: Record<string, number> = {
  BTCUSD: 1,
  EURUSD: 100000,
  GBPUSD: 100000,
  XAUUSD: 100,
};

export function contractSizeFor(pair: string): number {
  return CONTRACT_SIZE[pair.toUpperCase()] ?? 100000;
}

export interface RiskCalc {
  slDistance: number;
  tpDistance: number;
  riskUsd: number;
  targetUsd: number;
  /** Reward : risk, e.g. 2 means RR 1:2. */
  rr: number;
  intendedRiskUsd: number;
  realRiskPct: number;
  /** True when lot rounding pushed real risk noticeably above the target %. */
  roundedWarning: boolean;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function computeRisk(plan: TradePlan): RiskCalc {
  const slDistance = Math.abs(plan.entry - plan.sl);
  const tpDistance = Math.abs(plan.tp - plan.entry);
  const size = contractSizeFor(plan.pair);
  const riskUsd = round2(slDistance * plan.lot * size);
  const targetUsd = round2(tpDistance * plan.lot * size);
  const rr = slDistance > 0 ? round2(tpDistance / slDistance) : 0;
  const intendedRiskUsd = round2((plan.capital * plan.riskPct) / 100);
  const realRiskPct = plan.capital > 0 ? round2((riskUsd / plan.capital) * 100) : 0;
  return {
    intendedRiskUsd,
    realRiskPct,
    riskUsd,
    roundedWarning: realRiskPct - plan.riskPct > 0.02,
    rr,
    slDistance: round2(slDistance),
    targetUsd,
    tpDistance: round2(tpDistance),
  };
}

/** Invalidation rule: cancel the setup if H1 closes beyond the stop. */
export function invalidationRule(plan: TradePlan): string {
  return plan.direction === "long"
    ? `Hủy lệnh nếu H1 đóng cửa dưới ${plan.sl}`
    : `Hủy lệnh nếu H1 đóng cửa trên ${plan.sl}`;
}

export interface ValidationResult {
  valid: boolean;
  /** Non-trade video types run in "observe" mode: no Entry/SL/TP needed. */
  mode: "trade" | "observe";
  errors: string[];
  warnings: string[];
  risk: RiskCalc;
  invalidation: string;
}

export function validateTradePlan(
  plan: TradePlan,
  opts: { isTradeType?: boolean } = {},
): ValidationResult {
  const risk = computeRisk(plan);
  const invalidation = invalidationRule(plan);
  if (opts.isTradeType === false) {
    return {
      errors: [],
      invalidation,
      mode: "observe",
      risk,
      valid: true,
      warnings: ["Video không giao dịch — chế độ quan sát, không cần Entry / SL / TP."],
    };
  }

  const errors: string[] = [];
  const warnings: string[] = [];

  if (!Number.isFinite(plan.entry) || !Number.isFinite(plan.sl) || !Number.isFinite(plan.tp)) {
    errors.push("Entry / SL / TP phải là số hợp lệ.");
  } else if (plan.direction === "long") {
    if (!(plan.sl < plan.entry && plan.entry < plan.tp)) {
      errors.push("Lệnh Long không hợp lệ: cần SL < Entry < TP.");
    }
  } else if (!(plan.tp < plan.entry && plan.entry < plan.sl)) {
    errors.push("Lệnh Short không hợp lệ: cần TP < Entry < SL.");
  }

  if (Number.isFinite(plan.current)) {
    if (plan.direction === "long") {
      if (plan.current >= plan.tp) errors.push("Giá hiện tại đã vượt TP — kế hoạch không còn hiệu lực.");
      else if (plan.current <= plan.sl) errors.push("Giá hiện tại đã chạm SL — kế hoạch không còn hiệu lực.");
      else if (plan.current >= plan.entry) errors.push("Giá hiện tại đã vượt Entry — không còn là lệnh chờ hợp lệ.");
    } else {
      if (plan.current <= plan.tp) errors.push("Giá hiện tại đã vượt TP — kế hoạch không còn hiệu lực.");
      else if (plan.current >= plan.sl) errors.push("Giá hiện tại đã chạm SL — kế hoạch không còn hiệu lực.");
      else if (plan.current <= plan.entry) errors.push("Giá hiện tại đã vượt Entry — không còn là lệnh chờ hợp lệ.");
    }
  }

  if (plan.capital <= 0) errors.push("Vốn phải lớn hơn 0.");
  if (plan.lot <= 0) errors.push("Khối lượng (lot) phải lớn hơn 0.");
  if (plan.riskPct <= 0 || plan.riskPct > 5) errors.push("% rủi ro mỗi lệnh phải từ 0 đến 5%.");

  if (risk.rr > 0 && risk.rr < 2) {
    warnings.push(`RR hiện tại 1:${risk.rr} — nên đạt tối thiểu 1:2.`);
  }
  if (risk.roundedWarning) {
    warnings.push(
      `Rủi ro thực ${risk.realRiskPct}% ($${risk.riskUsd}) cao hơn mục tiêu ${plan.riskPct}% do làm tròn lot — cân nhắc giảm lot.`,
    );
  }
  if (plan.atr !== undefined && risk.slDistance > 0 && plan.atr > 0 && risk.slDistance < plan.atr * 0.5) {
    warnings.push("SL quá chặt so với ATR(14) — dễ bị quét stop.");
  }

  return { errors, invalidation, mode: "trade", risk, valid: errors.length === 0, warnings };
}

/** Export is blocked whenever the validator fails (trade types only). */
export function canExport(validation: ValidationResult): boolean {
  return validation.valid;
}

export const PRE_TRADE_CHECKLIST: string[] = [
  "Xu hướng H4/D1 cùng chiều với lệnh",
  "Entry nằm trong vùng giá trị (không đuổi giá)",
  "SL đặt sau cấu trúc, không đặt tròn số",
  "RR tối thiểu 1:2",
  "Rủi ro ≤ 1% vốn",
  "Không có tin đỏ (CPI / Fed / NFP) trong 2 giờ tới",
  "Spread bình thường, không vào lệnh lúc spread giãn",
  "Đã viết quy tắc vô hiệu: hủy nếu H1 đóng cửa vượt SL",
];
