# Đưa **PianoWeb Pro** lên GitHub Pages (gọn nhẹ, chạy tốt trên điện thoại)

Thư mục **`web/`** hoàn toàn **độc lập** — **KHÔNG** chứa bất kỳ code Java, Smali, APK hay thư viện `.so` nào của app gốc.

## Dung lượng thực tế của `web/`
| Thư mục | Dung lượng | Vai trò |
|---|---:|---|
| `src/` + `index.html` + `styles.css` | **0.10 MB** | Toàn bộ mã nguồn web & engine NMF |
| `public/sfx/` | **0.33 MB** | 8 hiệu ứng âm thanh gốc |
| `public/midi/` | **3.67 MB** | 2,243 file `.mid` chuẩn |
| `public/data/` | **38.20 MB** | 92 khóa học, 2,243 bài, 5,687 level, 3 model NMF |
| `public/bgm/` *(tùy chọn)* | **128.05 MB** | 46 file nhạc nền Public Domain (`.mp3`/`.ogg`) |

- **Bản đầy đủ (giữ cả nhạc nền MP3/OGG):** ~**170 MB** (vẫn dưới giới hạn 1 GB của GitHub Pages).
- **Bản siêu nhẹ (bỏ `public/bgm/`):** chỉ ~**42 MB** (bỏ dấu `#` trước dòng `public/bgm/` trong `web/.gitignore` nếu muốn push cực nhanh — vẫn đủ 2,243 MIDI & nhạc nền tự động khớp từng nốt!).

---

## Cách đưa lên GitHub Pages (3 bước)

1. Tạo một repository mới **trống** trên GitHub (ví dụ: `pianoweb-pro`).
2. Mở PowerShell **bên trong thư mục `web/`** (không phải thư mục gốc!):
   ```powershell
   cd "D:\MY_CODE\app simpyPiano\com.joytunes.simplypiano\web"
   git init
   git add .
   git commit -m "Deploy PianoWeb Pro"
   git branch -M main
   git remote add origin https://github.com/<TEN_GITHUB>/pianoweb-pro.git
   git push -u origin main
   ```
3. Trên GitHub: vào **Settings → Pages → Build and deployment**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` / `/ (root)`
   - Bấm **Save** → chờ ~1 phút là có link **HTTPS**:
     ```text
     https://<TEN_GITHUB>.github.io/pianoweb-pro/
     ```

---

## Cách dùng trên điện thoại (nghe nốt đàn piano thật)
- Vì GitHub Pages chạy **HTTPS**, trình duyệt điện thoại (**Chrome trên Android** / **Safari trên iPhone**) sẽ **cho phép truy cập Microphone trực tiếp**!
- Mở link trên điện thoại → **xoay ngang màn hình** → đặt lên giá nhạc piano → bấm **`Bật Micro`** → đánh đàn thật để máy nghe nốt.
- **Mẹo dùng như app thật:**
  - **iPhone (Safari):** bấm nút **Chia sẻ → Thêm vào Màn hình chính**.
  - **Android (Chrome):** bấm menu **⋮ → Cài đặt ứng dụng / Thêm vào Màn hình chính**.
  - File `manifest.json` đã cấu hình sẵn chế độ **toàn màn hình ngang (landscape)**!
