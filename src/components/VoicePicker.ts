// Voice picker — ONE section "Giọng đọc" (SPEC.md §5).
// One select field → popup listing voices, each with a listen-test button.
// Picking a voice applies it immediately. No separate apply step.
// Listen-test here uses the browser Web Speech API as PREVIEW ONLY and is
// clearly labelled simulated/test — real voices come from the local TTS
// bridge (VieNeu primary, Korva secondary) in the desktop app.

export interface VoiceOption {
  id: string;
  name: string;
  engine: "VieNeu" | "Korva";
  gender: "Nữ" | "Nam";
  note: string;
  sample: string;
}

export const VOICES: readonly VoiceOption[] = [
  { engine: "VieNeu", gender: "Nữ", id: "vieneu-minh-anh", name: "Minh Anh", note: "Ấm, rõ ràng — mặc định", sample: "Vàng đang tích lũy trong cờ tăng, chờ xác nhận rồi mới vào lệnh." },
  { engine: "VieNeu", gender: "Nam", id: "vieneu-quoc-bao", name: "Quốc Bảo", note: "Trầm, chắc chắn", sample: "Entry hai nghìn sáu trăm năm mươi, cắt lỗ hai nghìn sáu trăm ba mươi chín." },
  { engine: "VieNeu", gender: "Nữ", id: "vieneu-thu-hang", name: "Thu Hằng", note: "Sáng, nhanh, hợp tin tức", sample: "Tin CPI tối nay có thể quét cả hai đầu, đứng ngoài là lựa chọn an toàn." },
  { engine: "VieNeu", gender: "Nam", id: "vieneu-duc-anh", name: "Đức Anh", note: "Trẻ, năng động", sample: "Một lệnh, một bài học: rủi ro một phần trăm, chốt lời gấp đôi." },
  { engine: "VieNeu", gender: "Nữ", id: "vieneu-lan-chi", name: "Lan Chi", note: "Nhẹ, chậm rãi", sample: "Quản lý vốn quan trọng hơn dự đoán đúng." },
  { engine: "Korva", gender: "Nam", id: "korva-nam-1", name: "Korva Nam 1", note: "Tốt với thuật ngữ tiếng Anh", sample: "Bull Flag trên khung H1, chờ breakout với volume xác nhận." },
  { engine: "Korva", gender: "Nữ", id: "korva-nu-1", name: "Korva Nữ 1", note: "Tốt với thuật ngữ tiếng Anh", sample: "Risk reward một hai, stop loss rõ ràng, take profit gấp đôi." },
  { engine: "Korva", gender: "Nam", id: "korva-nam-2", name: "Korva Nam 2", note: "Giọng kể chuyện", sample: "Thị trường không thưởng cho người đúng nhiều nhất, mà thưởng cho người kỷ luật nhất." },
];

export function voiceById(id: string): VoiceOption {
  return VOICES.find((v) => v.id === id) ?? VOICES[0];
}

/** Preview-only speech (Web Speech API). Real app audio comes from local TTS. */
export function speakPreview(text: string): void {
  try {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "vi-VN";
    u.rate = 1;
    window.speechSynthesis.speak(u);
  } catch {
    // Preview speech unavailable — non-fatal.
  }
}

export function stopPreviewSpeech(): void {
  try {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
}

export function createVoicePicker(
  value: string,
  onSelect: (voiceId: string) => void,
): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "picker-wrap";
  const render = () => {
    const v = voiceById(value);
    wrap.innerHTML = `
      <label class="field-label">Giọng đọc</label>
      <button type="button" class="select-field select-field-full"><span class="sf-value">${v.name} · ${v.engine} · ${v.gender}</span><span class="sf-arrow">▾</span></button>
      <p class="muted small">Nghe thử là bản mô phỏng (Web Speech) — giọng thật từ TTS local trong app desktop.</p>
      <div class="voice-popup" hidden></div>`;
    const field = wrap.querySelector<HTMLButtonElement>(".select-field");
    const popup = wrap.querySelector<HTMLElement>(".voice-popup");
    field?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!popup) return;
      popup.hidden = !popup.hidden;
      if (!popup.hidden && popup.childElementCount === 0) {
        for (const voice of VOICES) {
          const row = document.createElement("div");
          row.className = "voice-row";
          row.innerHTML = `
            <button type="button" class="voice-pick"><strong>${voice.name}</strong><span>${voice.engine} · ${voice.gender} · ${voice.note}</span></button>
            <button type="button" class="btn btn-ghost btn-small" data-listen="${voice.id}">Nghe thử</button>`;
          row.querySelector(".voice-pick")?.addEventListener("click", () => {
            value = voice.id;
            onSelect(voice.id);
            if (popup) popup.hidden = true;
            render();
          });
          row.querySelector<HTMLButtonElement>("[data-listen]")?.addEventListener("click", (ev) => {
            ev.stopPropagation();
            speakPreview(voice.sample);
          });
          popup.appendChild(row);
        }
      }
    });
  };
  render();
  return wrap;
}
