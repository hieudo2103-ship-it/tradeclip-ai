// Music picker — Step 2 right side (SPEC.md §2.1 music module).
// 4 built-in copyright-free tracks (Pixabay, bundled in the real installer)
// + user-uploaded tracks via the File API. Volume slider + beat-sync toggle.
// SFX are NEVER shown here (they are mixed into the exported video only).

import { DEFAULT_BPM } from "../lib/beat-sync";

export interface MusicTrack {
  id: string;
  name: string;
  bpm: number;
  mood: string;
}

export const MUSIC_TRACKS: readonly MusicTrack[] = [
  { bpm: 118, id: "tu-tin", mood: "Tự tin, chắc chắn", name: "Tự tin" },
  { bpm: 126, id: "nang-dong", mood: "Nhanh, bắt nhịp", name: "Năng động" },
  { bpm: 100, id: "tap-trung", mood: "Chậm, tập trung", name: "Tập trung" },
  { bpm: 128, id: "chien-thang", mood: "Hào hứng, chốt lời", name: "Chiến thắng" },
];

export function musicById(id: string): MusicTrack {
  return MUSIC_TRACKS.find((t) => t.id === id) ?? MUSIC_TRACKS[0];
}

export interface MusicPickerState {
  musicId: string;
  volume: number;
  beatSyncEnabled: boolean;
  customMusicName: string;
}

export function createMusicPicker(
  state: MusicPickerState,
  onChange: (next: MusicPickerState) => void,
): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "picker-wrap";
  wrap.innerHTML = `
    <label class="field-label">Nhạc nền</label>
    <div class="track-list"></div>
    <label class="upload-music">
      <input type="file" accept="audio/*" hidden />
      <span class="btn btn-ghost btn-small">+ Thêm nhạc của bạn</span>
      <span class="custom-music-name muted small">${state.customMusicName ? `Đã chọn: ${state.customMusicName}` : "Chưa có nhạc tải lên"}</span>
    </label>
    <label class="field-label">Âm lượng nhạc <span class="vol-value">${Math.round(state.volume * 100)}%</span></label>
    <input type="range" class="volume-slider" min="0" max="100" value="${Math.round(state.volume * 100)}" />
    <label class="toggle-row"><input type="checkbox" class="beat-toggle" ${state.beatSyncEnabled ? "checked" : ""} /> Khớp nhạc theo nhịp <span class="muted small">(đổi cảnh, phụ đề và nến theo beat — ${musicById(state.musicId).bpm} BPM)</span></label>
    <p class="muted small">Nhạc có sẵn miễn phí bản quyền (Pixabay). Nhạc tải lên chỉ lưu trên máy của bạn.</p>`;

  const list = wrap.querySelector<HTMLElement>(".track-list");
  for (const track of MUSIC_TRACKS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `track-item${track.id === state.musicId ? " active" : ""}`;
    btn.innerHTML = `<strong>${track.name}</strong><span>${track.bpm} BPM · ${track.mood}</span>`;
    btn.addEventListener("click", () => {
      onChange({ ...state, musicId: track.id });
      list?.querySelectorAll(".track-item").forEach((el) => el.classList.remove("active"));
      btn.classList.add("active");
      const toggle = wrap.querySelector(".beat-toggle")?.parentElement?.querySelector("span");
      if (toggle) toggle.textContent = `(đổi cảnh, phụ đề và nến theo beat — ${track.bpm} BPM)`;
    });
    list?.appendChild(btn);
  }

  const fileInput = wrap.querySelector<HTMLInputElement>('input[type="file"]');
  fileInput?.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    onChange({ ...state, customMusicName: file.name, musicId: "custom" });
    const nameEl = wrap.querySelector(".custom-music-name");
    if (nameEl) nameEl.textContent = `Đã chọn: ${file.name}`;
  });

  const slider = wrap.querySelector<HTMLInputElement>(".volume-slider");
  slider?.addEventListener("input", () => {
    const vol = Number(slider.value) / 100;
    onChange({ ...state, volume: vol });
    const label = wrap.querySelector(".vol-value");
    if (label) label.textContent = `${slider.value}%`;
  });

  wrap.querySelector<HTMLInputElement>(".beat-toggle")?.addEventListener("change", (e) => {
    onChange({ ...state, beatSyncEnabled: (e.target as HTMLInputElement).checked });
  });

  return wrap;
}

export { DEFAULT_BPM };
