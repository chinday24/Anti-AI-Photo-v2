# Hướng dẫn tách riêng trang Admin & cơ chế Dùng thử 1 giờ (Mã CPU)

## 1. Admin đã được tách riêng hoàn toàn khỏi phần mềm khách hàng

- **Phần mềm khách hàng (`index.html` / file `.exe`)**:
  - Đã **gỡ bỏ hoàn toàn** nút Admin, màn hình đăng nhập Admin và mã nguồn trang quản trị.
  - Khách hàng chỉ nhìn thấy: **Mã CPU máy**, **Đồng hồ đếm ngược 1 giờ dùng thử**, và ô **Nhập / Đổi License Key**.
  - File `electron-builder.yml` đã thêm loại trừ `!dist/admin.html` và `!dist/assets/admin*` nên khi đóng gói `.exe`, trang Admin **không nằm trong file `.exe`**.

- **Trang Admin riêng (`admin.html`)**:
  - Mở bằng địa chỉ: **`<đường-dẫn-web>/admin.html`** (hoặc đưa riêng `dist/admin.html` + assets lên 1 hosting riêng như Firebase Hosting / Vercel / Netlify).
  - Chỉ tài khoản Google Super Admin đã xác minh (`chinhmanh29@gmail.com` hoặc `baebechinh@gmail.com`) hoặc Admin phụ trong `/admins` mới truy cập và thao tác được.

### Cách đưa trang Admin lên 1 URL hoàn toàn riêng (tùy chọn)
1. Chạy `npm run build` để tạo thư mục `dist/`.
2. Thư mục `dist/` có cả `index.html` (khách) và `admin.html` (Admin riêng).
3. Nếu muốn gửi phần mềm PC cho khách: chạy `build-windows.bat` -> file `.exe` tự động **chỉ đóng gói bản khách**, loại bỏ `admin.html`.
4. Với trang Admin: bạn chỉ cần mở `/admin.html` trên web quản trị riêng của mình (không chia sẻ đường dẫn này cho khách; kể cả ai đó biết link cũng không thể đọc/sửa nếu không đăng nhập đúng email Admin đã xác thực).

## 2. Cơ chế Mã CPU & Dùng thử 1 giờ

- **Định danh bằng mã CPU**:
  - Trên bản **Windows `.exe`** (Electron): ứng dụng đọc `ProcessorId` của CPU qua PowerShell/WMIC kết hợp `MachineGuid`, băm SHA-256 thành mã duy nhất dạng **`CPU-XXXX-XXXX-XXXX-XXXX`**.
  - Trên **trình duyệt web**: trình duyệt không cho phép đọc số serial CPU thô vì lý do bảo mật, nên dùng mã thiết bị **`WEB-XXXX-XXXX-XXXX-XXXX`**.
- **Dùng thử 1 giờ tự động & chống gian lận**:
  - Lần đầu máy mở app, server Firestore ghi nhận `/trials/{machineId}` với **giờ máy chủ (`request.time`)** và hết hạn đúng **1 giờ sau**.
  - Khi hết 1 giờ (hoặc bị Admin khoá / Key hết hạn):
    - Khách **vẫn xem & chỉnh sửa watermark** được.
    - **Mọi thao tác xuất ảnh (Output)** đều bị khoá: *Chép gửi khách (Ctrl+C)*, *Lưu đè về máy*, *Lưu sang thư mục mới*, *Tải file ZIP*, và *Xuất Google Drive*.
    - Khách phải **nhập License Key mới hoặc đổi Key** để mở khoá ngay.
  - Khách có xóa dữ liệu cục bộ, cài lại `.exe` hay vặn lùi đồng hồ Windows thì **vẫn bị khoá** vì thời gian hết hạn gắn chặt với mã CPU trên server.
