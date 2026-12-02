# Gói bàn giao Daily Gent cho Claude

Gói này chứa toàn bộ mã nguồn app v2.0.0, backend, frontend, model chạy trên thiết bị, ảnh mẫu, test và hướng dẫn tiếp tục build. Mã nguồn gốc ở commit `cb933b4c3947463dbbbad9beb472d6692042ed8f`.

## Bắt đầu

1. Giải nén vào workspace của Claude Code hoặc môi trường build có Node.js 24 trở lên.
2. Đọc `CLAUDE.md`, `BUILD_HANDOFF.md`, `README.md` và `PROMPT_CHO_CLAUDE.txt`.
3. Chạy:

```sh
npm ci
npm run check
npm test
npm run start:cloud
```

4. Kiểm tra `/api/health` ở cổng 3000. Khi chạy trên máy cá nhân có thể mở localhost:3000. Khi chạy trên cloud, dùng URL do nền tảng cấp; localhost của máy cloud không phải link mở trên thiết bị của bạn.

App hiện chạy trực tiếp từ `dist/`, không cần lệnh build đóng gói frontend. Không phải file HTML độc lập: đồng bộ Drive và đăng nhập cần backend Node cùng origin.

## Cách gửi Claude

Tải ZIP vào workspace Claude có khả năng đọc/giải nén file, rồi gửi nội dung `PROMPT_CHO_CLAUDE.txt`. Nếu giao diện Claude bạn dùng không nhận ZIP, giải nén trước và đưa thư mục vào Claude Code / workspace dự án.

`MANIFEST.json` ghi commit gốc và SHA-256 từng file. `VERIFICATION.txt` ghi kết quả kiểm tra gói bàn giao. Không kèm node_modules, .git, .openai/hosting.json, secret, runtime cache, database, ảnh riêng hoặc vector khuôn mặt của bạn. Test vẫn chứa dữ liệu giả lập và model pretrained đi kèm app.

Google OAuth được để cấu hình sau theo lựa chọn của chủ studio. Không cần cung cấp secret để kiểm tra syntax, unit tests hoặc giao diện setup.
