// Per-user seed — SPEC.md §10 (anti-duplicate).
// seed = deterministic hash(licenceKey + date + pair). The same user on the
// same day/pair gets the same variants; different users get different ones,
// so many users do not publish identical videos.

export function fnv1aHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export interface SeedInfo {
  seed: number;
  seedHex: string;
  /** Short variant code shown in the panel, e.g. TC-9F3A. */
  variantCode: string;
}

export function makeSeed(licenceKey: string, dateISO: string, pair: string): SeedInfo {
  const seed = fnv1aHash(`${licenceKey}|${dateISO}|${pair.toUpperCase()}`);
  const seedHex = seed.toString(16).toUpperCase().padStart(8, "0");
  return { seed, seedHex, variantCode: `TC-${seedHex.slice(0, 4)}` };
}

export function selectVariant<T>(seed: number, variants: readonly T[]): T {
  return variants[seed % variants.length];
}

export const HOOK_VARIANTS: readonly string[] = [
  "90% trader thua vì 1 lỗi này — bạn có mắc không?",
  "Vàng vừa phá cấu trúc H1 — đừng vào lệnh trước khi xem hết video này.",
  "1 lệnh, 1 bài học: entry này RR 1:2, SL rõ ràng.",
  "Đừng mua đuổi — chờ xác nhận rồi mới vào.",
  "Tin CPI tối nay có thể quét cả 2 đầu — đây là cách đứng ngoài.",
  "Mẫu hình này xuất hiện 3 lần tuần này — lần nào cũng đi đúng hướng.",
];

export const LESSON_VARIANTS: readonly string[] = [
  "Chờ xác nhận, không đoán đáy.",
  "SL là chi phí kinh doanh, không phải thất bại.",
  "RR 1:2 nghĩa là thắng 1 lệnh bù 2 lệnh thua.",
  "Quản lý vốn quan trọng hơn dự đoán đúng.",
  "Không giao dịch khi tin đỏ trong 2 giờ tới.",
  "Ghi nhật ký lệnh — lỗi lặp lại mới là lỗi thật.",
];

export const CTA_VARIANTS: readonly string[] = [
  "Follow kênh để nhận phân tích mỗi ngày.",
  "Lưu video này lại — khi nào gặp mẫu hình thì mở ra xem.",
  "Bình luận cặp tiền bạn muốn phân tích tiếp theo.",
  "Chia sẻ cho bạn trader đang thua lỗ vì đuổi giá.",
  "Xem video tiếp theo: 3 sai lầm khiến tài khoản cháy.",
  "Follow để không bỏ lỡ tin CPI tối nay.",
];

export interface ScriptVariants {
  hook: string;
  lesson: string;
  cta: string;
  variantCode: string;
  seed: number;
}

export function getScriptVariants(licenceKey: string, dateISO: string, pair: string): ScriptVariants {
  const info = makeSeed(licenceKey, dateISO, pair);
  return {
    cta: selectVariant(info.seed + 2, CTA_VARIANTS),
    hook: selectVariant(info.seed, HOOK_VARIANTS),
    lesson: selectVariant(info.seed + 1, LESSON_VARIANTS),
    seed: info.seed,
    variantCode: info.variantCode,
  };
}

/** Today's date as YYYY-MM-DD in local time. */
export function todayISO(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
