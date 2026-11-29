// API auto-detection — rules from docs/api-detection.md, in exact order.
// Check long prefixes FIRST. Generic `sk-` is NEVER hard-locked to ChatGPT.
// Veo has NO pasteable key and is never listed as a key type.

export type ApiProviderId =
  | "claude"
  | "elevenlabs"
  | "gemini"
  | "openai"
  | "groq"
  | "openrouter"
  | "perplexity"
  | "grok"
  | "replicate"
  | "maybe-openai"
  | "maybe-seedance"
  | "custom"
  | "unknown";

export type DetectionConfidence = "high" | "medium" | "low";

export interface DetectionResult {
  provider: ApiProviderId;
  label: string;
  confidence: DetectionConfidence;
  reason: string;
  /** True when the user should be asked for extra info (e.g. Seedance region). */
  askRegion?: boolean;
  askManualChoice?: boolean;
}

const HEX_48 = /^[0-9a-fA-F]{48}$/;

export function detectApiFromKey(rawKey: string): DetectionResult {
  const key = rawKey.trim();
  if (!key) {
    return { confidence: "low", label: "Chưa nhập key", provider: "unknown", reason: "Hãy dán API key để nhận diện." };
  }

  // 1. Claude — long prefixes first.
  if (key.startsWith("sk-ant-api03-") || key.startsWith("sk-ant-admin01-")) {
    return { confidence: "high", label: "Claude", provider: "claude", reason: "Tiền tố dài sk-ant-api03- / sk-ant-admin01- là của Claude." };
  }
  // 2. ElevenLabs — sk_ + 48 hex chars.
  if (key.startsWith("sk_") && HEX_48.test(key.slice(3))) {
    return { confidence: "high", label: "ElevenLabs", provider: "elevenlabs", reason: "Dạng sk_ + 48 ký tự hex là key ElevenLabs." };
  }
  // 3. Gemini (legacy AI Studio key) — AIza + ~35 chars, total ~39.
  if (/^AIza[0-9A-Za-z_-]{35}$/.test(key)) {
    return { confidence: "high", label: "Gemini", provider: "gemini", reason: "AIza + 35 ký tự (tổng ~39) là key Gemini AI Studio cũ." };
  }
  // 4. OpenAI — sk-proj- / sk-svcacct- / sk-admin-.
  if (key.startsWith("sk-proj-") || key.startsWith("sk-svcacct-") || key.startsWith("sk-admin-")) {
    return { confidence: "high", label: "ChatGPT (OpenAI)", provider: "openai", reason: "Tiền tố sk-proj- / sk-svcacct- / sk-admin- là của OpenAI." };
  }
  // 5. Groq
  if (key.startsWith("gsk_")) {
    return { confidence: "high", label: "Groq", provider: "groq", reason: "Tiền tố gsk_ là của Groq." };
  }
  // 6. OpenRouter
  if (key.startsWith("sk-or-")) {
    return { confidence: "high", label: "OpenRouter", provider: "openrouter", reason: "Tiền tố sk-or- là của OpenRouter." };
  }
  // 7. Perplexity
  if (key.startsWith("pplx-")) {
    return { confidence: "high", label: "Perplexity", provider: "perplexity", reason: "Tiền tố pplx- là của Perplexity." };
  }
  // 8. Grok (xAI)
  if (key.startsWith("xai-")) {
    return { confidence: "high", label: "Grok (xAI)", provider: "grok", reason: "Tiền tố xai- là của Grok (xAI)." };
  }
  // 9. Replicate
  if (key.startsWith("r8_")) {
    return { confidence: "high", label: "Replicate", provider: "replicate", reason: "Tiền tố r8_ là của Replicate." };
  }
  // Seedance via third-party gateway (sk-bp-) — before generic sk-.
  if (key.startsWith("sk-bp-")) {
    return {
      askRegion: true,
      confidence: "medium",
      label: "Có thể là Seedance (qua gateway)",
      provider: "maybe-seedance",
      reason: "sk-bp- thường là gateway BytePlus. Hãy xác nhận nhà cung cấp Seedance và vùng (region).",
    };
  }
  // 10. Remaining sk- — MAYBE ChatGPT / DeepSeek / other. Never hard-lock.
  if (key.startsWith("sk-")) {
    return {
      askManualChoice: true,
      confidence: "medium",
      label: "Có thể là ChatGPT / DeepSeek / khác",
      provider: "maybe-openai",
      reason: "sk- chung chung dùng ở nhiều nhà cung cấp (OpenAI cũ, DeepSeek…). Cần chọn tay và bấm Kiểm tra để xác nhận.",
    };
  }
  // 11. BytePlus ModelArk (Seedance) — ark prefix.
  if (key.startsWith("ark")) {
    return {
      askRegion: true,
      confidence: "medium",
      label: "Có thể là BytePlus ModelArk (Seedance)",
      provider: "maybe-seedance",
      reason: "Key ModelArk mới bắt đầu bằng ark. Hãy xác nhận vùng (region) và project.",
    };
  }
  // 12. No match.
  return {
    askManualChoice: true,
    confidence: "low",
    label: "Chưa nhận diện được — chọn tay",
    provider: "unknown",
    reason: "Không khớp mẫu key nào đã biết. Hãy chọn loại API tay hoặc dùng mục API tùy chỉnh.",
  };
}

/** Masked display, e.g. AIza...1234. Never reveal the full key in the UI. */
export function maskKey(key: string): string {
  const k = key.trim();
  if (k.length <= 8) return "****";
  return `${k.slice(0, 4)}...${k.slice(-4)}`;
}

/** Duplicate check against already-saved APIs (compared by masked key). */
export function isDuplicateKey(savedMaskedKeys: string[], rawKey: string): boolean {
  return savedMaskedKeys.includes(maskKey(rawKey));
}

export function findDuplicateKey(savedMaskedKeys: string[], rawKey: string): string | null {
  return isDuplicateKey(savedMaskedKeys, rawKey) ? maskKey(rawKey) : null;
}

/** Built-in provider choices shown in the manual-override dropdown. */
export const PROVIDER_LABELS: Record<ApiProviderId, string> = {
  claude: "Claude",
  custom: "API tùy chỉnh",
  elevenlabs: "ElevenLabs",
  gemini: "Gemini",
  grok: "Grok (xAI)",
  groq: "Groq",
  "maybe-openai": "Có thể là ChatGPT / DeepSeek / khác",
  "maybe-seedance": "Có thể là Seedance (ModelArk)",
  openai: "ChatGPT (OpenAI)",
  openrouter: "OpenRouter",
  perplexity: "Perplexity",
  replicate: "Replicate",
  unknown: "Chưa nhận diện được",
};
