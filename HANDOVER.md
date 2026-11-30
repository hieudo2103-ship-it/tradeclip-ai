# HANDOVER — Toàn bộ dự án App Video Trader (TradeClip AI)
# Ngày: 2026-11-28 — Dành cho Muse khác / máy Windows khác tiếp tục làm
# Cách dùng: đưa file này (kèm file zip project trên Drive) cho Muse mới, nói:
# "Đọc HANDOVER.md này rồi tiếp tục làm theo mục Việc còn lại, đừng hỏi lại những gì đã chốt."

## 1. Người dùng là ai
- Tên: Hiếu. Nói tiếng Việt, trả lời bằng tiếng Việt.
- Mục tiêu: làm app desktop sản xuất video ngắn về trader/forex, đăng TikTok / YouTube Shorts / Facebook Page Reels, theo phong cách các kênh trader đang viral.
- Cách làm việc của Hiếu: chỉ đạo bằng cảm nhận, sửa nhanh, ghét giao diện dài/rối/cuộn nhiều, muốn giao diện gọn, chuyên nghiệp, sang trọng, nhìn là biết dùng ngay, không cần học.

## 2. Sản phẩm đã chốt (không hỏi lại)
- Tên app (đề xuất, chưa phải tên chính thức cuối cùng): TradeClip AI.
- App cài trực tiếp trên máy khách hàng, offline-first, Hiếu chỉ quản lý key.
- **CHỈ WINDOWS** (quyết định 2026-11-28 21:09, thay thế quyết định cũ Windows + MacBook).
  Bỏ macOS: không .dmg/.app, không ký/notarize Apple, không cần tài khoản Apple Developer.
- Mô hình: **Hybrid Local-first**.
  - Lõi chạy offline trên máy khách, 0đ API: TTS tiếng Việt local, chart animation local, render FFmpeg local, template viral local.
  - Cloud AI chỉ là tùy chọn, khách tự gắn API key của mình (BYOK).
- App chia 2 phần, 2 trang riêng biệt (không phải 1 trang dài cuộn):
  - **Cơ bản** (Offline): không cần API, làm video chuẩn 30s với TTS local, chart, template.
  - **Chuyên sâu**: cần gắn API key ngoài, làm video chuyên nghiệp/đẹp hơn (AI viết kịch bản, Veo/Seedance B-roll/intro, giọng/avatar cao cấp).
- Bán API là sản phẩm RIÊNG, ngoài app. Hiếu bán API rẻ riêng, khách mua ngoài rồi tự dán key vào app (BYOK). App KHÔNG bán credit/wallet trong app, chỉ có ô "dán API key".
- Độ dài video KHÔNG cố định 30s nữa: theo nội dung — tin ngắn 15-20s, phân tích mẫu hình 30-45s, bản tin 45-60s. Có lựa chọn: Tự động theo nội dung (mặc định) hoặc tay 15/30/45/60/90s.
- 1 key = 1 máy DUY NHẤT (Team key = 3 máy). Khách muốn dùng cả Windows + máy khác thì cần 2 key (hoặc key Team).
- Không kích hoạt key thì KHÔNG vào được app. Màn hình kích hoạt chặn toàn bộ Cơ bản/Chuyên sâu. Key chính là tài khoản, không có đăng nhập email/mật khẩu riêng.

## 3. Gói key / giá (đã dùng trong admin demo + server, Hiếu chưa xác nhận chính thức là giá cuối)
- Dùng thử 7 ngày / 20 video
- Pro 1 tháng / 100 video / 299.000₫
- Pro 1 năm / 1000 video / 1.990.000₫
- Team 3 máy / 300 video / 4.990.000₫
- Kiểm tra online 7 ngày/lần, offline tối đa 30 ngày, chuyển máy 1-2 lần/năm (phải hủy máy cũ trước).

## 4. Những thứ đã làm xong (tới 2026-11-28 tối)
### 4.1 Bản chạy thử web (trial) — artifact, KHÔNG phải app thật
- Slug: `ban-chay-thu-nghiem-app-video-trader`
- Trạng thái: ĐẠT — sẵn sàng làm app thật (kiểm tra cuối 2026-11-28).
- 3 bước: 1 Chủ đề (1 hàng gọn: cặp + chủ đề + độ dài, mỗi cái mở popup) → 2 Xem trước & Âm thanh (giọng + nhạc nằm trong panel xem trước) → 3 Xuất bản.
- 12 dạng video Cơ bản, mỗi dạng 1 layout/frame riêng: so sánh 2 cặp, thuật ngữ không chart, tổng kết phiên, cảnh báo tin/lịch kinh tế, sai lầm thường gặp, tâm lý giao dịch + 6 dạng gốc (Bull Flag, Double Bottom, Myth-Buster, 1 Lệnh 1 Bài Học, Tin 30s, Thuật Ngữ).
- Validator kế hoạch giao dịch: Entry phải nằm giữa SL và TP đúng chiều, giá hiện tại chưa vượt TP/SL, RR tính lại từ số thật, chặn xuất khi sai. Số đã kiểm chứng: XAUUSD Entry 2650.0 / SL 2639.4 / TP 2671.2 / giá hiện tại 2645.2, vốn $2.000, rủi ro 1%, lot 0.02 → risk $21.20 / target $42.40, RR 1:2, rủi ro thật 1.06% (do làm tròn lot).
- Phụ đề: làm theo kiểu CapCut — tạo xong audio giọng đọc trước, lấy timing từng từ thật rồi mới căn phụ đề, không chạy theo thời gian tính sẵn. Không có chữ "karaoke" trong khung video. Chia dòng theo cụm từ, không để từ lẻ 1-2 từ cuối dòng.
- Chart: phong cách TradingView/MT5, nến H1 thật, 1080x1920 (9:16), trục giá phải, trục giờ dưới, volume, EMA 9, Entry/SL/TP vẽ như chart thật. Tốc độ chart 1x/1.5x/2x, mặc định 1.5x.
- SFX ẩn hoàn toàn khỏi giao diện, chỉ trộn vào video xuất: quẹt thẻ lúc vào lệnh, tiếng tiền lúc chạm TP, ting-ting cuối video.
- Giọng đọc: 1 ô chọn duy nhất, bấm mở popup, nghe thử từng giọng rồi bấm chọn là áp dụng ngay, không có nút áp dụng riêng.
- Chuyên sâu: gắn API (tự nhận dạng loại API từ key + kiểm tra 4 bước + lưu key đã che + danh sách API đã thêm), upload ảnh/video để phân tích, tự phân tích/lọc/chia file dài thành clip ngắn, tự tìm tin tức + ảnh miễn phí bản quyền, làm video tin tức phải ghi rõ nguồn (tên + link + giờ đăng), không bịa tin, không có nguồn thì không dùng.
- Key gate + quản lý tài khoản/key gộp vào icon góc phải trên cùng (gói, hạn, video đã dùng/còn lại, đổi key, gia hạn, đăng xuất).

### 4.2 Trang quản lý key & khách (admin demo, dữ liệu demo)
- Slug artifact: `quan-ly-key-khach-hang-app-video-trader`
- Tạo key theo gói, list key (tên khách, key đã che, gói, ngày tạo/hạn, trạng thái, máy đã kích hoạt, video đã dùng/còn lại), tìm kiếm/lọc, khóa/mở khóa, gia hạn, đổi key, thu hồi/xóa, xem chi tiết khách.
- Đây là DEMO, chưa nối với server thật. Key tạo ở đây KHÔNG kích hoạt được app trial.

### 4.3 App thật — code trong thư mục này (`trader-video-app/`)
- Frontend `src/` (vanilla TS + Vite): flow 3 bước, 12 dạng video, validator, api-detect, seed chống trùng, caption theo cụm từ, beat-sync. `npm run build` pass (22 modules).
- Backend Rust `src-tauri/` (Tauri 2): 13 commands, licence activate/status/logout/deactivate, Hardware-ID chỉ lưu SHA-256 hash, keyring, `tts_synthesize`, `render_video`, `api_detect`. `cargo test` 11/11 pass, `cargo check` sạch.
- Python `python/`: `tts_bridge.py` (VieNeu chính, Korva phụ, faster-whisper khi có; không model thì exit 3, không bịa giọng), `render.py` (Pillow + FFmpeg, render thật 1080x1920 15s MP4 đã kiểm chứng bằng smoke test), `sfx.py`, `chart_data.py`.
- Licence client đã sửa để khớp server thật: gọi `/api/v1/activate`, đọc `expires_at`/`videos_left`/`videos_limit`/`machines_quota`.
- Nút Export đã nối thật: validator → tạo audio TTS trước → build project JSON → render MP4.
- **CHƯA CÓ file .exe/.msi/.dmg.** Chưa có release build, chưa ký, chưa có runner Windows/Mac.
  → ĐÃ CÓ từ 2026-11-29: build Windows run #3 trên GitHub Actions THÀNH CÔNG — `TradeClip AI_0.1.0_x64-setup.exe` (3,00 MiB, NSIS) + `.msi` (4,22 MiB, WiX). Nhưng bản đó chỉ là khung app (7 MB): KHÔNG có `python/`, KHÔNG có FFmpeg, KHÔNG có model giọng — xem mục 4.7 (bản "full").
- **CHƯA TẢI model TTS** (VieNeu ~330-750MB, Korva). Chưa cài faster-whisper/onnxruntime → chưa có voiceover thật.
  → Từ 2026-11-29: model KHÔNG đi kèm installer mà do app tự tải ở lần chạy đầu (mục 4.7). Tên file + kích thước thật đã xác minh trên Hugging Face, ghi trong `python/setup_manifest.json`.
- **CHƯA CHỌN nguồn giá H1 thật + nguồn lịch kinh tế** (cần Hiếu quyết nhà cung cấp/chi phí).
- HyperFrames chưa tích hợp (render hiện dùng Pillow + FFmpeg trực tiếp).

### 4.4 Server quản lý key + khách — 2 bản, cùng API/luật, CHƯA deploy live
- Bản Node + SQLite: `server/` — test 26/26 pass.
- Bản Cloudflare Workers + D1: `server-cloudflare/` — test 25/25 pass. CHỈ chạy quản lý key + khách, không TTS/render/video/tin tức/BYOK. Cần tài khoản Cloudflare + domain của Hiếu mới deploy được.
- Server chỉ lưu dữ liệu licence/khách, KHÔNG lưu video/upload/API key BYOK của khách. Request chứa field API key bị từ chối 400.
- Admin login: Hiếu tự đặt `ADMIN_PASSWORD_HASH` + `ADMIN_TOKEN_SECRET`, không có mật khẩu ghi cứng trong code.

### 4.5 Build .exe bằng GitHub Actions (đã chạy thành công lần đầu 2026-11-29)
- File: `.github/workflows/build-windows.yml` (đã kiểm tra YAML pass).
- Repo GitHub của Hiếu: `hieudo2103-ship-it / tradeclip-ai` — https://github.com/hieudo2103-ship-it/tradeclip-ai
- Cách chạy: push code lên repo → tab Actions → "Build Windows (.exe/.msi)" → Run workflow → chờ 10-20 phút → Artifacts → tải "TradeClip-Windows" (chứa .exe NSIS + .msi WiX).
- Run #1 (22:57) lỗi: thiếu `projectPath: src-tauri`. Run #2 (23:10) lỗi: thiếu `bundle.icon` + thiếu 3 file PNG icon. Run #3 (23:28) **THÀNH CÔNG trong 6 phút** — artifact 7 MB, SHA256 `c419c685d753587b71ec30e269a891079c40a6a896c4d772751ad7a43c8dcf33`. Build chưa ký → Windows SmartScreen sẽ cảnh báo ("More info" → "Run anyway").
- **Workflow tải FFmpeg lúc build** (bước "Download FFmpeg"): `ffmpeg.exe` ~132 MB bị gitignore nên không push lên repo được — workflow tự tải bản LGPL 9.1 static của BtbN/FFmpeg-Builds (`ffmpeg-n9.1-latest-win64-lgpl-9.1.zip`, SHA-256 đã kiểm chứng 2026-11-30), kiểm tra SHA-256 của file zip, giải nén lấy `ffmpeg.exe`, kiểm tra `ffmpeg -version` không có cờ `--enable-gpl`/`--enable-nonfree` (LGPL guard). Nếu bước này lỗi, build dừng lại. ⚠️ KHÔNG dùng gyan.dev 9.1 "essentials" nữa: kiểm tra từ chính file nhị phân ngày 2026-11-30 thấy nó chứa `--enable-gpl --enable-version3` (không phải LGPL) — build run #4 đã bị LGPL guard chặn vì vậy.
- Lưu ý: Muse hiện tại CHƯA đăng nhập GitHub (`gh auth status`: not logged in), nên KHÔNG tự push code lên repo của Hiếu được. Hiếu phải tự upload code lên repo qua web, hoặc cấp quyền cho Muse mới trên máy Windows (đăng nhập `gh auth login` ở máy đó, hoặc thêm Muse làm collaborator).

### 4.7 Bản cài "full" — cài xong dùng luôn (làm ngày 2026-11-29)
Khách cài xong KHÔNG phải cài thêm Python/FFmpeg/model bằng tay. Cách làm:
- **Đóng gói kèm installer:** thư mục `python/` (tts_bridge, render, sfx, chart_data, requirements-runtime*.txt, setup_manifest.json) qua `resources` trong `tauri.conf.json`, và `ffmpeg.exe` (~132 MB, LGPL 9.1 static của BtbN/FFmpeg-Builds) qua `sidecars/windows-x64/ffmpeg.exe`. `ffmpeg.exe` bị gitignore (~132 MB, không upload qua web được) nên workflow GitHub Actions tự tải lúc build (mục 4.5). `ffprobe.exe` KHÔNG đóng gói — `render.py` tự đọc thông tin video bằng `ffmpeg -i` khi không có ffprobe.
- **Python + thư viện: KHÔNG đóng gói kèm installer.** Đã đo thực tế 2026-11-29: 117 MB wheel tối thiểu → cài xong ~524 MB trên ổ đĩa; cộng model ~785 MB + FFmpeg 105 MB thì installer sẽ >900 MB, GitHub Actions artifact + upload qua browser không chịu nổi, khách cũng không muốn tải file to vậy. Thay vào đó app tự tải ở lần chạy đầu (dưới đây).
- **Cài đặt lần đầu (first-run setup):** màn hình hiện TRƯỚC màn hình kích hoạt key, chạy 1 lần duy nhất, có thanh tiến trình + kiểm tra kích thước từng file:
  1. Python 3.12.10 embeddable (~10,6 MB zip, SHA-256 đã pin) → giải nén vào `%APPDATA%/com.tradeclip.app/python-runtime/`, bật `import site` trong `python312._pth`, chạy get-pip.py, rồi `pip install` bộ tối thiểu (29 wheel, 117 MB: onnxruntime, faster-whisper, Pillow, numpy, soundfile, requests + `vieneu==3.8.5`/`korvatts==0.1.3`/`faster-whisper==1.2.1` cài `--no-deps` — đã kiểm chứng trên Linux là import được mà không cần gradio/librosa, tiết kiệm ~138 MB so với `pip install` đầy đủ 255 MB).
  2. FFmpeg: chỉ tải khi bản đóng gói bị thiếu (bản dev) — bình thường đã có sẵn trong installer.
  3. Model giọng (tải từ Hugging Face, lưu vào `%APPDATA%/com.tradeclip.app/models/`, kiểm tra đúng kích thước từng file — HF không công bố SHA-256 từng file nên KHÔNG có checksum để pin, đừng bịa):
     - BẮT BUỘC: VieNeu v3 Turbo int8 (~158 MB) + codec MOSS (~86 MB) — tổng lần tải đầu bắt buộc ≈ **374 MB** (Python 10,6 + get-pip 2,3 + wheel 117 + VieNeu int8 158 + codec 86).
     - Mặc định chọn: faster-whisper base (~141 MB) — cần cho phụ đề theo timing từng từ thật.
     - Tùy chọn (bỏ chọn để tải nhẹ hơn, mở lại màn hình này tải thêm sau): KorvaTTS (~382 MB), VieNeu fp32 (~453 MB, chỉ khi int8 bị méo tiếng trên CPU không có VNNI).
     - Tất cả model nếu tải hết: ~785 MiB — quá to để đóng gói kèm installer.
  - Code: lệnh Rust `setup_status` / `setup_run` trong `src-tauri/src/setup.rs` (manifest nhúng từ `python/setup_manifest.json`, tải có kiểm tra size/SHA-256, giải nén zip có chống zip-slip, sự kiện tiến trình `setup-progress`), màn hình frontend `src/pages/Setup.ts` (móc vào `src/main.ts` trước key gate; nút "Cài đặt lần đầu" trong popup tài khoản để mở lại sau). Bỏ qua được ("Để sau") — khi nào cần giọng/render thì app báo thiếu và mở lại màn hình này.
- **Bridge tìm đường dẫn mới:** `main.rs` ưu tiên Python embeddable trong app-data, rồi mới tới Python hệ thống (chỉ máy dev); luôn truyền `TRADECLIP_MODEL_DIR`, `HF_HOME=<models>/hf-cache`, `HF_HUB_OFFLINE=1` (bridge không được tự tải model giữa chừng) và `TRADECLIP_FFMPEG` (ffmpeg đóng gói) cho bridge. `tts_bridge.py` đã sửa: layout model mới `vieneu/onnx_int8|onnx_update` + codec qua HF cache, `--precision int8` (mặc định) / `fp32`, faster-whisper dùng thẳng thư mục `models/whisper/base`. `render.py`/`sfx.py` dùng `TRADECLIP_FFMPEG`/`--ffmpeg`, ffprobe tùy chọn, SFX tổng hợp vào thư mục tạm (không ghi vào thư mục resource chỉ-đọc).
- **Script tải tay (dev):** `scripts/download-models.ps1` / `.sh` đã viết lại từ manifest (không còn TODO tên file/checksum), sinh bởi `scripts/generate-download-scripts.py` — sửa manifest rồi chạy lại generator, đừng sửa tay 2 script đó.
- **Kích thước installer mới (ước tính, chưa build):** ~113 MB (app ~7 MB + ffmpeg.exe ~105 MB). Lần chạy đầu tải thêm ~374 MB bắt buộc (+141 MB whisper mặc định = ~515 MB tổng lần đầu).
- **Đã kiểm chứng trên Linux 2026-11-29:** `npm run build` pass (24 modules), `cargo check` pass, `cargo test` **11/11 pass** (cần workaround trên VM này vì thiếu gói -dev GTK/WebKit: tạo file `.pc` stub trong `/tmp/gtk-pc` + symlink `.so` trong `/tmp/gtk-link`, xem `PKG_CONFIG_PATH=/tmp/gtk-pc RUSTFLAGS="-L /tmp/gtk-link" cargo test`; `apt install libgtk-3-dev` bị kẹt do held packages), `py_compile` pass, `tts_bridge.py --check` pass (báo đúng: model chưa có, codec chưa có, whisper chưa có), `download-models.sh --dry-run` pass. **Chưa kiểm chứng, phải chờ build Windows trên GitHub Actions:** toàn bộ luồng setup thật (tải Python embeddable + pip install trên Windows, tải model, `setup_run` chạy thật), màn hình Setup hiển thị, ffmpeg đóng gói có chạy không, voiceover thật + render MP4 thật trên máy Windows.
- **SỬA LỖI 2026-11-30 (Hiếu test bản full #5 trên máy Windows thật):** màn hình Cài đặt lần đầu dừng ở "Đang cài pip" với lỗi "Không tìm thấy file requirements-runtime.txt trong bản cài" — code setup tìm file requirements trong thư mục `python/` đóng gói theo đường dẫn `resource_dir/python/...`, nhưng trên bản cài Windows thật thì Tauri đặt file đóng gói ở vị trí khác nên không tìm thấy. Sửa: nhúng 2 file requirements (`requirements-runtime.txt`, `requirements-runtime-nodeps.txt`) thẳng vào binary bằng `include_str!` (như `setup_manifest.json`), lúc setup ghi ra thư mục app-data rồi mới `pip install -r` từ đó — không còn phụ thuộc đường dẫn đóng gói nữa. Đồng thời `find_bridge` trong `main.rs` thử thêm cả đường dẫn "phẳng" (`resource_dir/<script>`, `exe_dir/resources/<script>`, `exe_dir/<script>`) để phòng khi thư mục `python/` đóng gói bị trải phẳng. Sau sửa: `cargo check` pass, `cargo test` **11/11 pass** trên Linux (với workaround stub GTK như trên). Build #6 trên GitHub Actions sẽ kiểm chứng luồng setup thật trên Windows.

### 4.6 Đã thử cài trên VPS của Muse (2026-11-28 tối)
- VPS là Linux, không phải Windows → không build được .exe, không test được installer Windows.
- App desktop Linux build chạy được dưới màn hình ảo Xvfb (sống 25s, không crash), chỉ có cảnh báo libEGL DRI3 (vô hại, do không có card đồ họa). Chạy thẳng không màn hình thì panic ở GTK init.
- `npm run build` pass, server Node 26/26, server Cloudflare 25/25, TTS check: cả 2 engine đều chưa có model.

## 5. Cấm kỵ (đừng làm sai lại)
- Valtec TTS và VietTTS là CC BY-NC 4.0, phi thương mại — KHÔNG ship trong app trả phí nếu chưa có văn bản cho phép của tác giả. Giọng thương mại an toàn: VieNeu-TTS (Apache-2.0, chính) + KorvaTTS (Apache-2.0, phụ).
- Không bịa tin tức, không dùng nguồn mơ hồ. Không có nguồn = không dùng. Video tin tức phải ghi tên nguồn + link + giờ đăng trong video và mô tả.
- Không để chữ "karaoke" hay "biểu đồ thật H1" trong khung video.
- Mọi con số hiển thị (script, giọng đọc, chart, validator) phải lấy từ cùng 1 nguồn kế hoạch giao dịch đã kiểm chứng, không để lệch nhau.
- Không bịa giọng đọc / không tạo audio giả khi chưa có model TTS — video không tiếng thì ghi rõ là không tiếng.
- Không invent API key, mật khẩu admin, dữ liệu khách thật. Chỉ dùng demo seed đã ghi rõ là demo.

## 6. Việc còn lại (theo thứ tự ưu tiên)
1. Đưa code lên GitHub repo `hieudo2103-ship-it/tradeclip-ai` (lưu ý: `sidecars/windows-x64/ffmpeg.exe` 105 MB bị gitignore, KHÔNG upload qua browser được — workflow tự tải lúc build), chạy workflow Actions, tải .exe về, cài thử trên máy Windows thật, test theo đúng thứ tự: mở app → màn hình **Cài đặt lần đầu** tự tải Python + thư viện + model giọng (có tiến trình, ~515 MB lần đầu gồm whisper) → kích hoạt key → làm 1 video (giọng VieNeu thật, phụ đề theo timing thật) → xuất MP4 (ffmpeg đóng gói sẵn).
2. ~~Tải model VieNeu/Korva + cài faster-whisper/onnxruntime (`scripts/download-models.ps1` trên Windows), test voiceover thật + sync giọng-phụ đề.~~ → Đã thay bằng cơ chế tự tải trong app (mục 4.7); script tay chỉ còn để dev dùng khi cần pre-seed (`scripts/download-models.ps1`, đã viết lại từ manifest, không còn TODO).
3. Hiếu chọn nguồn giá H1 thật + nguồn lịch kinh tế (nhà cung cấp/chi phí).
4. Deploy server licence: chọn 1 trong 2 — Cloudflare Workers + D1 (cần tài khoản + domain Hiếu) HOẶC Node + SQLite trên VPS (cần VPS + domain + HTTPS). Nhớ đổi mật khẩu admin trước khi deploy.
5. Nối 3 mảnh lại: client licence trong app Tauri → URL server thật; trang admin → endpoint server thật (hiện vẫn demo).
6. Test đủ flow 3 bước cho cả 12 dạng video, sync giọng-phụ đề, audio (giọng + nhạc + SFX), key gate, trên máy Windows thật có màn hình.
7. Sau đó mới tính: ký code Windows (tránh SmartScreen), bundle nhạc/SFX thật (Pixabay, offline), tích hợp HyperFrames nếu cần.

## 7. File / link quan trọng
- Project zip mới nhất trên Google Drive (cùng link, đã cập nhật nhiều lần):
  https://drive.google.com/file/d/15pssmaizbk3WJGG_AefAqyOpzU3WTdKn/view?usp=drivesdk
  File ID: `15pssmaizbk3WJGG_AefAqyOpzU3WTdKn` — file `trader-video-app.zip`
- GitHub repo: https://github.com/hieudo2103-ship-it/tradeclip-ai
- Cấu trúc thư mục chính:
  - `README.md` / `SPEC.md` / `CHECKLIST.md` — mô tả, spec kỹ thuật, checklist việc làm
  - `src/` — frontend (3 bước, 12 dạng video)
  - `src-tauri/` — backend Rust + `tauri.conf.json` (bundle chỉ nsis/msi, Windows only)
  - `python/` — TTS bridge, render, SFX, chart data
  - `server/` — licence server Node + SQLite
  - `server-cloudflare/` — licence server Cloudflare Workers + D1 (chỉ key + khách)
  - `.github/workflows/build-windows.yml` — build .exe trên GitHub Actions
  - `scripts/download-models.sh` / `.ps1` — tải model TTS (chưa chạy)
  - `docs/platforms.md` — ghi chú Windows-only (phần macOS cũ chỉ còn để tham khảo)
- File này: `HANDOVER.md` (đọc file này trước khi làm tiếp).

## 8. Lệnh hay dùng (trên máy Windows, trong thư mục project)
- Build frontend: `npm run build`
- Build .exe local (cần Rust + Node trên Windows): `npm run build:win`
- Test server Node: `cd server && npm test` (26 test)
- Test server Cloudflare: `cd server-cloudflare && npm test` (25 test, cần wrangler)
- Kiểm tra TTS: `python python/tts_bridge.py --check`
- Tải model TTS (Windows): `powershell -ExecutionPolicy Bypass -File scripts/download-models.ps1`
- Render thử: `python python/render.py --smoke-test` (ra `out/smoke-test.mp4` 1080x1920 15s)
