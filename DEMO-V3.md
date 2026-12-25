# Chạy thử Anti AI Photo V3 Demo

Nhánh `demo-v3-app` dành riêng cho kiểm thử, không merge vào phiên bản bán chính thức.

## Bản EXE
Vào Actions > Build Admin V3 Demo EXE > run mới nhất > Artifacts > Anti-AI-Photo-V3-DEMO.
Hoặc trên Windows, checkout nhánh demo rồi chạy `npm install` và `npm run dist:win:portable` (cần Node.js 22, mạng để tải thư viện và model).
Mở EXE portable trong thư mục release.

## Thử key
1. Mở mục License Key của app, sao chép mã CPU.
2. Bấm **Mở Admin V3 Demo**. Admin V3 có giao diện V2 và chạy tại cổng localhost riêng của app.
3. Tạo License Key, dán đúng mã CPU và chọn 1 giờ / gói ngày / vĩnh viễn.
4. Sao chép key, quay lại app và nhập key.
5. Có thể thử cộng giờ, khóa, mở khóa, hoàn tiền, đổi giá hoặc xem doanh số. App kiểm tra key mỗi 15 giây; nếu khoá hay hết giờ thì khóa xuất ảnh.

Dữ liệu thử được lưu riêng trong thư mục dữ liệu người dùng **Anti AI Photo V3 DEMO**. Không ghi vào Firebase thật. Không sử dụng bản demo để bán key. App cần đang mở để trang quản trị localhost hoạt động. Chỉ trừ thời gian theo nhịp xác thực đang chạy, không trừ khoảng cách mất kết nối dài; không hỗ trợ chế độ offline/bản dùng thử chính thức.
