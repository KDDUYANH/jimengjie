# Chạy Daily Gent Studio trên máy cá nhân

Hướng dẫn này dành cho chủ studio chạy app trên PC/Mac của mình, lưu dữ liệu lên Google Drive thật và bật Magnific API. Không có bước nào yêu cầu dán secret vào chat hay vào mã nguồn.

## 1. Cài đặt và chạy

Yêu cầu: Node.js 24 trở lên (https://nodejs.org), Git.

```bash
git clone https://github.com/KDDUYANH/jimengjie.git
```

```bash
cd jimengjie/daily-gent-studio
```

```bash
npm ci
```

```bash
npm run start:cloud
```

Mở http://localhost:3000. Khi chưa cấu hình OAuth, app hiển thị trang hướng dẫn kết nối và `/api/health` trả `oauthConfigured:false`. Đây là trạng thái đúng, không phải lỗi.

Windows PowerShell dùng cùng các lệnh trên. Lần đầu chạy, Windows có thể hỏi quyền mạng cho Node; chỉ cần cho phép mạng riêng.

## 2. Lưu dữ liệu lên Google Drive thật

Tạo file `.env` cạnh `package.json` từ `.env.example`:

```ini
GOOGLE_CLIENT_ID=<client id của OAuth Web application>
GOOGLE_CLIENT_SECRET=<client secret>
PUBLIC_BASE_URL=http://localhost:3000
OWNER_EMAIL=<email Google của chủ studio>
PORT=3000
```

Các bước trong Google Cloud Console (https://console.cloud.google.com):

1. Tạo project, bật **Google Drive API**.
2. **OAuth consent screen**: chọn External, điền tên app, thêm email chủ studio vào **Test users** nếu app ở chế độ Testing.
3. **Credentials → Create credentials → OAuth client ID → Web application**.
4. **Authorized redirect URIs**: thêm chính xác `http://localhost:3000/auth/google/callback`.
5. Sao chép Client ID và Client Secret vào `.env`.

Khởi động lại `npm run start:cloud`, mở http://localhost:3000, bấm **Kết nối Google Drive**. App chỉ nhận đúng tài khoản trong `OWNER_EMAIL`, dùng scope `drive.file`, tự tạo thư mục **Daily Gent** và file `workspace-v4.json` làm bản chính. Mọi ảnh được tải lên trước, đọc lại và kiểm hash trước khi app báo "Đã xác minh trên Drive".

`PUBLIC_BASE_URL` chỉ chấp nhận `http://localhost` hoặc HTTPS. Nếu muốn mở từ điện thoại trong cùng mạng, cần đặt reverse proxy HTTPS (ví dụ Cloudflare Tunnel) và đổi cả `PUBLIC_BASE_URL` lẫn redirect URI sang origin HTTPS đó.

Thư mục `.daily-gent-private/` chứa cache SQLite và khóa mã hóa refresh token; giữ nguyên khi khởi động lại và không đưa vào Git. Mật khẩu kho khuôn mặt chỉ nằm trong RAM trình duyệt.

## 3. Bật Magnific API

1. Đăng nhập https://www.magnific.com, vào **Organization → API Keys**, tạo key. API chạy theo credits; mọi tác vụ qua API đều trừ credits kể cả khi gói web app là Unlimited.
2. Thêm vào `.env`:

```ini
MAGNIFIC_API_KEY=<key của bạn>
```

3. Khởi động lại server. Trang **Magnific Studio** sẽ hiện ô **MAGNIFIC API** với trạng thái "API đã cấu hình".

Ba tác vụ được hỗ trợ, đều chỉ chạy sau khi bạn bấm xác nhận chi phí:

| Tác vụ | Endpoint Magnific | Dùng cho |
| --- | --- | --- |
| Upscaler Precision | `POST /v1/ai/image-upscaler-precision` | Tăng độ phân giải trung thực cho ảnh đã duyệt trước khi xuất |
| Upscaler Creative | `POST /v1/ai/image-upscaler` | Thêm chi tiết có kiểm soát, mặc định `soft_portraits`, resemblance +3 |
| Flux 2 Pro · ảnh identity | `POST /v1/ai/text-to-image/flux-2-pro` | Tạo ảnh mới từ ảnh chuẩn gốc đã xác nhận cộng mô tả POSE / STYLE / CONTENT / MEMORY |

Nguyên tắc giữ nguyên: chỉ ảnh chuẩn gốc đã xác nhận identity được gửi làm ảnh identity; ảnh ref chỉ đi bằng văn bản; vector mặt không bao giờ rời trình duyệt; kết quả nhập về chỉ mang vai trò generated để đánh giá, không vào identity hay training. Workflow Nano Banana riêng tư tại Magnific vẫn dùng qua gói handoff vì API công khai không expose workflow đó.

Server đọc trạng thái tác vụ bằng polling (không cần webhook hay URL công khai). Nếu `MAGNIFIC_API_KEY` sai, app báo "Magnific từ chối API key" và không tạo tác vụ.

## 4. Kiểm tra nhanh

```bash
npm run check
```

```bash
npm test
```

```bash
npx playwright install chromium
```

```bash
npm run test:browser
```

Kiểm tra sức khỏe server:

```bash
curl http://localhost:3000/api/health
```

Kết quả mong đợi khi đã cấu hình đủ: `oauthConfigured:true` và `magnific:"api"`.
