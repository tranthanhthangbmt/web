# PianoWeb

Trang web luyện đàn piano sử dụng trực tiếp thuật toán nhận diện đa âm (polyphonic) **16kHz FFT + β-NMF (β = 0.5)** và dữ liệu bài hát/level trích xuất từ APK Simply Piano trong workspace.

## Cách chạy nhanh

Chạy HTTP server từ thư mục `web/`:

```powershell
cd web
python -m http.server 8080
```

Sau đó mở trình duyệt (khuyến nghị Chrome/Edge để hỗ trợ tốt Micro & Web MIDI):

```text
http://localhost:8080
```

> Lưu ý: Trình duyệt yêu cầu chạy trên `http://localhost` hoặc `https://` để cấp quyền truy cập **Microphone** và **Web MIDI**.

## Cấu trúc dữ liệu đã trích xuất (`web/public/data/`)

- `nmf_4_5_octave.json` (57 × 171, MIDI 33–88 = A1–E6) — mô hình NMF chính
- `nmf_4_octave.json` (50 × 155, MIDI 36–84 = C2–C6)
- `nmf_3_octave.json` (37 × 142, MIDI 48–83 = C3–B5)
- `engine_config.json` — các ngưỡng đã tinh chỉnh từ `GameConfig.json`
- `courses.json` — 52 khóa học
- `songs_index.json` / `songs_playable.json` — 1,925 bài hát kèm nốt tay trái/tay phải, BPM, nhịp
- `levels_index.json` + `levels/*.json` — 4,782 level chơi được (chia 11 shard để tải nhanh)

Để trích xuất lại từ `resources/assets` và `sources/xc`:

```powershell
python web/scripts/extract_data.py
```

## Lưu ý về dữ liệu

- Toàn bộ dữ liệu nốt nhạc, cấu trúc khóa học, level, và từ điển phổ NMF nằm sẵn trong APK đã được trích xuất đầy đủ.
- File nhạc nền `.m4a` (`bgm`) của từng bài hát không nằm trong APK (app gốc tải từ CDN riêng) nên bản web dùng bộ tổng hợp âm thanh piano Web Audio để **Nghe thử** trực tiếp từ dữ liệu nốt.
