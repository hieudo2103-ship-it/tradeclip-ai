// Captions — voice-first (CapCut-style), SPEC.md §5–§6.
// Rule: TTS audio is created FIRST, real per-word timestamps come from that
// audio (faster-whisper in the real app). Captions align to those real
// timestamps — never pre-calculated time or fixed even splits.
// The word "karaoke" (and "biểu đồ thật H1") must NEVER appear inside the
// video frame — only the spoken caption text.

export interface TimedWord {
  word: string;
  start: number;
  end: number;
}

export interface CaptionCue {
  text: string;
  start: number;
  end: number;
  words: TimedWord[];
}

/** Labels that must never appear inside the video frame. */
export const FORBIDDEN_IN_FRAME: readonly string[] = ["karaoke", "biểu đồ thật H1"];

export function sanitizeFrameText(text: string): string {
  let out = text;
  for (const banned of FORBIDDEN_IN_FRAME) {
    out = out.replace(new RegExp(banned, "gi"), "").replace(/\s{2,}/g, " ").trim();
  }
  return out;
}

/** Compound phrases that must never be split across lines. */
export const PROTECTED_PHRASES: readonly string[] = [
  "xác nhận",
  "tích lũy",
  "đóng cửa",
  "cắt lỗ",
  "chốt lời",
  "điểm vào lệnh",
  "quản lý vốn",
  "không phải",
];

function chunkWords(words: string[], maxWords = 7): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  for (const w of words) {
    current.push(w);
    if (current.length >= maxWords) {
      chunks.push(current);
      current = [];
    }
  }
  if (current.length > 0) chunks.push(current);
  // No orphan 1–2 word final phrase: merge it into the previous chunk
  // when that keeps the previous chunk within a readable size.
  if (chunks.length >= 2) {
    const last = chunks[chunks.length - 1];
    const prev = chunks[chunks.length - 2];
    if (last.length <= 2 && prev.length + last.length <= 9) {
      chunks[chunks.length - 2] = [...prev, ...last];
      chunks.pop();
    }
  }
  return chunks;
}

/** Re-join protected 2-word phrases with a non-breaking space for chunking. */
function joinProtected(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const next = words[i + 1] ?? "";
    const pair = `${words[i]} ${next}`.toLowerCase().replace(/[.,;:]/g, "");
    if (i + 1 < words.length && (PROTECTED_PHRASES as readonly string[]).includes(pair)) {
      out.push(`${words[i]}\u00A0${words[i + 1]}`);
      i++;
    } else {
      out.push(words[i]);
    }
  }
  return out;
}

/**
 * Split script text into phrases of 3–7 words. Breaks after a comma,
 * period, dash or semicolon; never splits a protected phrase.
 */
export function splitIntoPhrases(text: string): string[] {
  const clean = sanitizeFrameText(text);
  const clauses = clean.split(/(?<=[,.;:—–-])\s+/).filter(Boolean);
  const phrases: string[] = [];
  for (const clause of clauses) {
    const words = clause.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    const joined = joinProtected(words);
    for (const chunk of chunkWords(joined, 7)) {
      phrases.push(chunk.join(" ").replace(/\u00A0/g, " "));
    }
  }
  // Merge a trailing 1–2 word phrase into the previous one.
  if (phrases.length >= 2) {
    const lastWords = phrases[phrases.length - 1].split(" ").length;
    const prevWords = phrases[phrases.length - 2].split(" ").length;
    if (lastWords <= 2 && prevWords + lastWords <= 9) {
      phrases[phrases.length - 2] = `${phrases[phrases.length - 2]} ${phrases[phrases.length - 1]}`;
      phrases.pop();
    }
  }
  return phrases;
}

/**
 * Split one phrase into balanced display lines (max ~4 words/line),
 * keeping lines even in length and never leaving a 1-word orphan line.
 */
export function splitCaptionLines(phrase: string, maxWordsPerLine = 4): string[] {
  const words = phrase.split(/\s+/).filter(Boolean);
  if (words.length <= maxWordsPerLine) return [phrase];
  const half = Math.ceil(words.length / 2);
  const first = words.slice(0, half);
  const second = words.slice(half);
  if (second.length === 1 && first.length > 2) {
    second.unshift(first.pop() as string);
  }
  return [first.join(" "), second.join(" ")];
}

/**
 * Align captions to REAL word timestamps (from finished TTS audio).
 * Groups consecutive words into 3–7 word cues; each cue's start/end come
 * from the first/last word's real timestamps. No even splits.
 */
export function alignWordsToCaptions(words: TimedWord[]): CaptionCue[] {
  const cues: CaptionCue[] = [];
  let current: TimedWord[] = [];
  const flush = () => {
    if (current.length === 0) return;
    cues.push({
      end: current[current.length - 1].end,
      start: current[0].start,
      text: current.map((w) => w.word).join(" "),
      words: [...current],
    });
    current = [];
  };
  for (const w of words) {
    current.push(w);
    const endsSentence = /[.,;:!?]$/.test(w.word);
    if (current.length >= 7 || (endsSentence && current.length >= 3)) flush();
  }
  flush();
  if (cues.length >= 2 && cues[cues.length - 1].words.length <= 2) {
    const last = cues.pop() as CaptionCue;
    const prev = cues[cues.length - 1];
    prev.end = last.end;
    prev.text = `${prev.text} ${last.text}`;
    prev.words = [...prev.words, ...last.words];
  }
  return cues;
}

/** Find the cue active at time `t` (seconds), if any. */
export function captionCueAt(cues: CaptionCue[], t: number): CaptionCue | null {
  for (const cue of cues) {
    if (t >= cue.start && t < cue.end) return cue;
  }
  return null;
}

/** Find the word active at time `t` inside a cue (for gold highlighting). */
export function activeWordAt(cue: CaptionCue | null, t: number): string | null {
  if (!cue) return null;
  for (const w of cue.words) {
    if (t >= w.start && t < w.end) return w.word;
  }
  return null;
}

/**
 * Risk warning: centred, much smaller than captions, muted, exactly 2 lines.
 */
export function formatRiskWarning(
  text = "Cảnh báo rủi ro: Giao dịch có rủi ro, có thể mất vốn. Đây không phải lời khuyên đầu tư.",
): [string, string] {
  const words = text.split(/\s+/).filter(Boolean);
  const half = Math.ceil(words.length / 2);
  return [words.slice(0, half).join(" "), words.slice(half).join(" ")];
}
