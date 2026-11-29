// Topic picker — Step 1 compact row (SPEC.md §1.1–§1.2).
// One row: pair select + topic select + length select, each opens a popup.
// No long lists on the main page. "Hôm nay có gì mới" + script detail live
// behind "Xem thêm".

export interface VideoType {
  id: string;
  name: string;
  layout: string;
  suggested: string;
  isTrade: boolean;
  script: string;
}

export const PAIRS: readonly string[] = ["XAUUSD", "EURUSD", "BTCUSD", "GBPUSD"];

export const VIDEO_TYPES: readonly VideoType[] = [
  { id: "bull-flag", isTrade: true, layout: "Biểu đồ + Entry/SL/TP", name: "Bull Flag", script: "Vàng đang tích lũy trong cờ tăng sau nhịp bứt phá. Chờ xác nhận, vào lệnh theo xu hướng, cắt lỗ dưới đáy cờ, chốt lời gấp đôi khoảng rủi ro.", suggested: "Tự động 30–45 giây" },
  { id: "double-bottom", isTrade: true, layout: "Biểu đồ + Entry/SL/TP", name: "Double Bottom", script: "Đáy đôi đã hình thành, giá hai lần bật lên từ cùng một vùng. Chờ đóng cửa trên đường cổ rồi mới vào lệnh, cắt lỗ dưới đáy thứ hai.", suggested: "Tự động 30–45 giây" },
  { id: "myth-buster", isTrade: true, layout: "Biểu đồ + thẻ chữ", name: "Myth-Buster (phá tin đồn)", script: "Tin đồn: cứ tin tốt là giá tăng. Sự thật: giá đã phản ánh tin từ trước, cú tăng chỉ đến khi có xác nhận kỹ thuật. Đừng mua vì tin, hãy mua vì cấu trúc.", suggested: "Tự động 30–45 giây" },
  { id: "one-trade-one-lesson", isTrade: true, layout: "Biểu đồ + Entry/SL/TP", name: "1 Lệnh 1 Bài Học", script: "Một lệnh, một bài học: entry đúng vùng, cắt lỗ rõ ràng, chốt lời gấp đôi rủi ro. Thắng hay thua, bài học vẫn ở lại.", suggested: "Tự động 30–45 giây" },
  { id: "news-30s", isTrade: false, layout: "Thẻ tin + biểu đồ", name: "Tin 30 giây", script: "Tin mới: chỉ số CPI công bố tối nay. Thị trường có thể biến động mạnh trong 2 giờ sau tin. Đứng ngoài nếu chưa có kế hoạch rõ ràng.", suggested: "15–20 giây" },
  { id: "glossary", isTrade: false, layout: "Thẻ chữ lớn, không biểu đồ", name: "Thuật Ngữ", script: "Thuật ngữ hôm nay: cắt lỗ. Cắt lỗ là mức giá bạn chấp nhận thoát lệnh khi phân tích sai. Không có cắt lỗ, một lệnh sai có thể xóa cả tài khoản.", suggested: "Tự động 30–45 giây" },
  { id: "compare-pairs", isTrade: true, layout: "Chia đôi màn hình, 2 biểu đồ", name: "So sánh 2 cặp tiền", script: "Cùng một lúc, vàng mạnh hơn euro. Dòng tiền đang chọn tài sản trú ẩn. So sánh sức mạnh tương đối trước khi chọn cặp để giao dịch.", suggested: "45 giây" },
  { id: "explain-term", isTrade: false, layout: "Thẻ chữ lớn", name: "Giải thích thuật ngữ (không biểu đồ)", script: "RR 1:2 nghĩa là gì? Bạn rủi ro 1 để kỳ vọng lãi 2. Chỉ cần thắng 4 lệnh trên 10, tài khoản vẫn tăng trưởng.", suggested: "30 giây" },
  { id: "session-recap", isTrade: false, layout: "Bảng tổng kết", name: "Tổng kết phiên", script: "Tổng kết phiên London: vàng tăng, đô la yếu, bitcoin đi ngang. Phiên New York cần chú ý tin CPI lúc 19 giờ 30.", suggested: "30–45 giây" },
  { id: "news-alert", isTrade: false, layout: "Khung lịch kinh tế", name: "Cảnh báo tin tức / lịch kinh tế", script: "Cảnh báo: tin đỏ CPI trong 2 giờ tới. Không vào lệnh breakout trước tin. Chờ tin ra, chờ xác nhận, rồi mới hành động.", suggested: "15–30 giây" },
  { id: "common-mistakes", isTrade: false, layout: "Danh sách sai lầm", name: "Sai lầm thường gặp", script: "Ba sai lầm đốt tài khoản nhanh nhất: đuổi giá, gỡ lệnh thua bằng lệnh lớn hơn, và không đặt cắt lỗ. Bạn mắc lỗi nào?", suggested: "30–45 giây" },
  { id: "psychology", isTrade: false, layout: "Khung trích dẫn", name: "Tâm lý giao dịch", script: "Thị trường không thưởng cho người đúng nhiều nhất, mà thưởng cho người kỷ luật nhất. Kỷ luật là giữ đúng kế hoạch dù cảm xúc nói ngược lại.", suggested: "30 giây" },
];

export const LENGTH_OPTIONS: readonly { id: string; label: string; seconds: number | null }[] = [
  { id: "auto", label: "Tự động theo nội dung (mặc định)", seconds: null },
  { id: "15", label: "15 giây — tin ngắn", seconds: 15 },
  { id: "30", label: "30 giây", seconds: 30 },
  { id: "45", label: "45 giây", seconds: 45 },
  { id: "60", label: "60 giây — bản tin", seconds: 60 },
  { id: "90", label: "90 giây — phân tích sâu", seconds: 90 },
];

export function videoTypeById(id: string): VideoType {
  return VIDEO_TYPES.find((t) => t.id === id) ?? VIDEO_TYPES[0];
}

export function lengthSeconds(lengthId: string, topicId: string): number {
  const opt = LENGTH_OPTIONS.find((o) => o.id === lengthId);
  if (opt?.seconds) return opt.seconds;
  const t = videoTypeById(topicId);
  if (t.id === "news-30s") return 18;
  if (t.id === "news-alert") return 22;
  if (t.id === "compare-pairs") return 45;
  return 38;
}

/** Small popup anchored under a select field. Returns the popup element. */
export function openPopup(anchor: HTMLElement, title: string): HTMLElement {
  closePopups();
  const pop = document.createElement("div");
  pop.className = "popup";
  pop.innerHTML = `<div class="popup-title">${title}</div><div class="popup-body"></div>`;
  anchor.parentElement?.appendChild(pop);
  return pop.querySelector(".popup-body") as HTMLElement;
}

export function closePopups(): void {
  document.querySelectorAll(".popup").forEach((p) => p.remove());
}

export interface TopicPickerState {
  pair: string;
  topicId: string;
  length: string;
}

export function createTopicPicker(
  state: TopicPickerState,
  onChange: (next: TopicPickerState) => void,
): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "topic-row";
  wrap.innerHTML = `
    <button type="button" class="select-field" data-field="pair"><span class="sf-label">Cặp tiền</span><span class="sf-value">${state.pair}</span><span class="sf-arrow">▾</span></button>
    <button type="button" class="select-field" data-field="topic"><span class="sf-label">Chủ đề video</span><span class="sf-value">${videoTypeById(state.topicId).name}</span><span class="sf-arrow">▾</span></button>
    <button type="button" class="select-field" data-field="length"><span class="sf-label">Độ dài</span><span class="sf-value">${LENGTH_OPTIONS.find((o) => o.id === state.length)?.label ?? "Tự động"}</span><span class="sf-arrow">▾</span></button>`;

  const refresh = () => {
    const pairBtn = wrap.querySelector<HTMLElement>('[data-field="pair"] .sf-value');
    const topicBtn = wrap.querySelector<HTMLElement>('[data-field="topic"] .sf-value');
    const lenBtn = wrap.querySelector<HTMLElement>('[data-field="length"] .sf-value');
    if (pairBtn) pairBtn.textContent = state.pair;
    if (topicBtn) topicBtn.textContent = videoTypeById(state.topicId).name;
    if (lenBtn) lenBtn.textContent = LENGTH_OPTIONS.find((o) => o.id === state.length)?.label ?? "Tự động";
  };

  wrap.querySelectorAll<HTMLButtonElement>(".select-field").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const field = btn.dataset.field as string;
      const body = openPopup(btn, field === "pair" ? "Chọn cặp tiền" : field === "topic" ? "Chọn chủ đề video" : "Chọn độ dài video");
      if (field === "pair") {
        for (const p of PAIRS) {
          const item = document.createElement("button");
          item.type = "button";
          item.className = "popup-item";
          item.textContent = p;
          item.addEventListener("click", () => { state.pair = p; onChange({ ...state }); refresh(); closePopups(); });
          body.appendChild(item);
        }
      } else if (field === "topic") {
        for (const t of VIDEO_TYPES) {
          const item = document.createElement("button");
          item.type = "button";
          item.className = "popup-item popup-item-2line";
          item.innerHTML = `<strong>${t.name}</strong><span>${t.layout} · ${t.suggested}</span>`;
          item.addEventListener("click", () => { state.topicId = t.id; onChange({ ...state }); refresh(); closePopups(); });
          body.appendChild(item);
        }
      } else {
        for (const o of LENGTH_OPTIONS) {
          const item = document.createElement("button");
          item.type = "button";
          item.className = "popup-item";
          item.textContent = o.label;
          item.addEventListener("click", () => { state.length = o.id; onChange({ ...state }); refresh(); closePopups(); });
          body.appendChild(item);
        }
      }
    });
  });
  document.addEventListener("click", closePopups);
  return wrap;
}

/** "Hôm nay có gì mới" — collapsed by default, behind "Xem thêm". */
export function createTodaySection(): HTMLElement {
  const sec = document.createElement("div");
  sec.className = "collapsible";
  sec.innerHTML = `
    <button type="button" class="collapsible-head">Hôm nay có gì mới <span class="chev">▾</span></button>
    <div class="collapsible-body" hidden>
      <ul class="today-list">
        <li><strong>CPI Mỹ 19:30 tối nay</strong> — tin đỏ, biến động mạnh có thể xảy ra trong 2 giờ sau tin. Nguồn: ForexFactory — Lịch kinh tế, cập nhật 07:00 hôm nay.</li>
        <li><strong>XAUUSD đang nóng</strong> — vàng tích lũy quanh vùng cao, mẫu Bull Flag xuất hiện trên H1.</li>
        <li><strong>Mẫu hình mới:</strong> Double Bottom trên EURUSD H4, chờ xác nhận đóng cửa trên đường cổ.</li>
      </ul>
      <p class="muted small">Kịch bản hôm nay khác hôm qua vì có tin CPI mới, cặp nóng đổi sang XAUUSD và mẫu hình mới xuất hiện. Nội dung trên là dữ liệu mô phỏng trong bản frontend — bản thật lấy tin/gía trực tiếp kèm nguồn, link và giờ đăng.</p>
    </div>`;
  const head = sec.querySelector<HTMLButtonElement>(".collapsible-head");
  const body = sec.querySelector<HTMLElement>(".collapsible-body");
  head?.addEventListener("click", () => {
    if (!body) return;
    body.hidden = !body.hidden;
    head.querySelector(".chev")!.textContent = body.hidden ? "▾" : "▴";
  });
  return sec;
}

/** Script detail — collapsed by default, behind "Xem thêm". */
export function createScriptSection(script: string, variantCode: string, dateLabel: string): HTMLElement {
  const sec = document.createElement("div");
  sec.className = "collapsible";
  sec.innerHTML = `
    <button type="button" class="collapsible-head">Xem thêm: kịch bản hôm nay <span class="chev">▾</span></button>
    <div class="collapsible-body" hidden>
      <p class="script-text">${script}</p>
      <p class="muted small">Ngày tạo kịch bản: ${dateLabel} · Mã biến thể: ${variantCode} (mỗi tài khoản một biến thể khác nhau để tránh trùng video).</p>
      <button type="button" class="btn btn-ghost btn-small" data-action="reshuffle">Đổi kịch bản khác</button>
    </div>`;
  const head = sec.querySelector<HTMLButtonElement>(".collapsible-head");
  const body = sec.querySelector<HTMLElement>(".collapsible-body");
  head?.addEventListener("click", () => {
    if (!body) return;
    body.hidden = !body.hidden;
    head.querySelector(".chev")!.textContent = body.hidden ? "▾" : "▴";
  });
  return sec;
}
