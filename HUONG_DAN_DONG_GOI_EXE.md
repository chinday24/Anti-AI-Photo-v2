# Hướng dẫn đóng gói Anti AI Photo thành file Windows (.exe)
> **Bản quyền phần mềm:** © 2026 **Chinh**

## Đóng gói tự động trên đám mây (GitHub Actions — không cần máy Windows)
1. Bấm nút **GitHub** trong AI Studio để đồng bộ toàn bộ mã nguồn lên repository GitHub của bạn.
2. GitHub Actions sẽ **tự động chạy** workflow **`Build Windows EXE`** (cấu hình tại `.github/workflows/build-windows-exe.yml`).
   - Bạn cũng có thể chạy thủ công bất kỳ lúc nào: mở tab **Actions** → chọn **Build Windows EXE** → bấm **Run workflow**.
3. Chờ khoảng 3–5 phút đến khi có dấu tích xanh, kéo xuống mục **Artifacts** và tải **`Anti-AI-Photo-Windows-EXE`** (gồm cả bản cài đặt **`Anti-AI-Photo-1.0.0-x64-nsis.exe`** và bản chạy ngay **`Anti-AI-Photo-Portable-1.0.0-x64.exe`**).
4. *(Tùy chọn)* Khi tạo tag phiên bản (ví dụ `v1.0.0`), workflow sẽ tự đính kèm 2 file `.exe` vào mục **Releases** của repo.

## Cách nhanh nhất trên máy Windows (1 chạm)
1. Cài **Node.js LTS** (bản 20 trở lên) tại `https://nodejs.org`.
2. Giải nén toàn bộ mã nguồn ứng dụng vào một thư mục trên máy Windows.
3. Nhấp đúp chạy file **`build-windows.bat`**.
4. Chờ 1–3 phút, thư mục `release\` sẽ tự mở với 2 file `.exe`:
   - **`Anti-AI-Photo-1.0.0-x64-nsis.exe`**: Bộ cài đặt Windows (tạo shortcut Desktop / Start Menu, cho chọn thư mục cài).
   - **`Anti-AI-Photo-Portable-1.0.0-x64.exe`**: Bản chạy ngay không cần cài đặt.

## Đóng gói bằng dòng lệnh (PowerShell / CMD)
```bash
npm install
npm install --no-save electron electron-builder
npm run dist:win
```
Hoặc chỉ xuất bản Portable:
```bash
npm run dist:win:portable
```

## Thu phóng cửa sổ & Phím tắt tiện dụng
- **Kéo viền cửa sổ** tự do (kích thước tối thiểu `760×540` để dùng tốt cả màn hình nhỏ hoặc chia đôi màn hình Windows).
- **Tự ghi nhớ kích thước & vị trí** cửa sổ cho lần mở sau.
- **`Ctrl +`** / **`Ctrl -`** / **`Ctrl 0`**: Phóng to / thu nhỏ / đặt lại giao diện (`70%` – `150%`).
- **`F11`**: Bật / tắt toàn màn hình.
- Trong bản `.exe`, thanh chân trang có sẵn các nút **`−` / `100%` / `+`** và nút **Toàn màn hình**.

## Tính năng chuyên biệt trên bản PC Windows (`.exe`)
- **Mở dùng ngay, không bắt đăng nhập Google**: Chỉ yêu cầu đăng nhập Google khi bạn muốn tải ảnh lên Google Drive.
- **Lưu đè trực tiếp đúng cấu trúc thư mục**: Hỗ trợ mở thư mục **Tên Trường / Lớp / Tên / file ảnh**, đọc thẳng từ ổ cứng siêu nhẹ (không tốn hàng GB RAM), sau đó **ghi đè an toàn từng file ảnh gốc** (giữ nguyên tên tiếng Việt và đuôi `.jpg`/`.png`/`.webp`, không tạo thư mục hay file rác) và có nút **Mở thư mục trên máy tính** ngay khi xong.
- **Bộ nhớ & GPU**: Mở rộng giới hạn JS heap lên **6GB**, bật tăng tốc GPU (`enable-gpu-rasterization`, `enable-webgl`).
- **Chạy nền không bị chậm / ngủ**: Tắt tự giảm tốc khi thu nhỏ cửa sổ và tự **chặn Windows vào chế độ Sleep** trong lúc đang xuất 500–1.200 ảnh.
- **Tối ưu RAM & tốc độ**: Nạp ảnh tức thì, tái sử dụng canvas pool, mặt nạ né mặt siêu nhẹ (`<1ms/ảnh`), hiển thị ảnh thu nhỏ cuộn dần (filmstrip & Preview), xử lý song song **2 / 4 / 6 luồng** kèm tự thử lại và nút **Dừng**.
