# Daily Gent Studio trên Cloud

Bản 2.0 mở rộng dashboard tiếng Việt hiện có bằng backend Node.js 24 và Express 5. Google Drive là kho chính cho ảnh, dự án, nhân vật, ref và vector mã hóa; SQLite cùng IndexedDB là cache và hàng đợi đồng bộ. Bản Sites cũ vẫn dùng được để xuất dữ liệu trên thiết bị đó.

## Chạy app

```sh
npm ci
npm run start:cloud
```

Server nghe `0.0.0.0:3000`. Khi thiếu OAuth, app vẫn chạy và hiển thị trang hướng dẫn kết nối; không báo giả đã đồng bộ. Phiên Cloud hiện tại chạy theo phiên làm việc, chưa phải dịch vụ 24/7.

Cấu hình bằng Secrets / environment variables của Cloud hoặc file `.env` được bỏ qua bởi Git, dựa trên `.env.example`:

- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: OAuth **Web application client** của bạn, không dùng token từ plugin ChatGPT.
- `PUBLIC_BASE_URL`: origin HTTPS thực tế của HTTP Preview cổng 3000, không có dấu `/` cuối. Không tự đoán URL. Có thể dùng localhost khi phát triển.
- Authorized redirect URI trong Google Cloud Console: **origin thực tế + `/auth/google/callback`**. Bật Google Drive API, cấu hình OAuth consent screen và thêm email chủ vào test users nếu app ở chế độ Testing.
- `OWNER_EMAIL`: tài khoản được phép dùng studio; mặc định là tài khoản chủ đã thống nhất. Đăng nhập tài khoản khác bị từ chối.
- `DAILY_GENT_DATA_DIR`: thư mục riêng cho SQLite và khóa mã hóa OAuth; mặc định `.daily-gent-private/` đã bị loại khỏi Git. Giữ thư mục này khi restart cùng máy. Máy mới phải đăng nhập lại; dữ liệu chính tải lại từ Drive.

Scopes: `openid email https://www.googleapis.com/auth/drive.file`. Chỉ dùng các file app được tạo/cấp quyền. Không mở quyền chia sẻ Drive. Google OAuth refresh token được mã hóa trên server bằng khóa riêng nằm ngoài Git; khóa này khác khóa khuôn mặt của người dùng.

## Dữ liệu và đồng bộ

Sau lần đăng nhập đầu tiên, app tạo thư mục private **Daily Gent** gồm ảnh gốc, ảnh tham khảo, kết quả, workspace, vector mã hóa và sao lưu. `workspace-v4.json` là bản chính nguyên khối; thư mục vector giữ các snapshot ciphertext cùng revision. Ảnh có `driveFileId`, SHA-256 và vai trò; dự án và nhân vật tham chiếu ID.

Ảnh tải trước, workspace ghi sau. Chỉ báo đồng bộ sau khi đã tải lại và kiểm tra hash/nội dung trên Drive. Writer được tuần tự hóa trong một server Cloud. Mỗi thay đổi có `requestId` và `baseRevision`; mất phản hồi được đối chiếu lại, retry không tạo ảnh mới. Hai thiết bị sửa cùng revision sẽ nhận 409, giữ bản nháp. Mở **Cloud & đồng bộ → Xuất bản nháp & tải Drive** để giữ bản nháp trước khi nhận bản chính. Không chạy nhiều server đồng thời dùng cùng workspace.

IndexedDB riêng `daily-gent-cloud-v4` giữ ảnh cache, metadata và outbox đã bỏ vector thô. Server SQLite chỉ giữ chỉ mục/cache/outbox và OAuth ciphertext. Bản nháp còn trên thiết bị cho đến khi Drive xác minh. Mất mạng/quota/quyền truy cập hiển thị lỗi và cho thử lại. Xóa dữ liệu trình duyệt sẽ mất những thay đổi chưa đồng bộ.

Ảnh tối đa 12 MB/file và 100 ảnh/workspace; tối đa 500 dự án. Mỗi lần upload tối đa 12 ảnh. File video xuất bằng browser được tải xuống thiết bị; lưu kết quả ảnh vào thư viện sẽ đồng bộ. Nhạc và video tải xuống chưa tự upload Drive.

## Kho khuôn mặt và vai trò ảnh

Trong **Cloud & đồng bộ**, tạo mật khẩu ít nhất 12 ký tự. Khóa được dẫn xuất bằng PBKDF2 SHA-256 600.000 vòng, salt 16 byte; từng vector mã hóa AES-GCM-256 với IV ngẫu nhiên 12 byte. AAD gắn profile, asset, model, revision và hash ảnh. Mật khẩu và CryptoKey chỉ ở RAM của trình duyệt, không vào server hoặc IndexedDB. Reload/đăng xuất khóa kho. Ảnh gốc và metadata không mã hóa đầu cuối; bản sao lưu có ảnh gốc cùng vector ciphertext.

Kho khóa vẫn chỉnh được ghi chú/dự án và giữ nguyên ciphertext. Chỉ **Xóa đặc trưng**, xóa profile, chuyển khỏi identity hoặc đặt lại kho mới bỏ vector khỏi workspace đang dùng. Snapshot/backup cũ giữ ciphertext để phục hồi. Quên mật khẩu: xuất bản sao lưu, đặt lại kho rồi phân tích lại ảnh gốc. Không có cơ chế lấy lại mật khẩu.

Chỉ ảnh gốc được chủ xác nhận đúng nhân vật mới lưu vector. Ảnh generated chỉ đối chiếu trong RAM, không được dùng làm identity/training. Kho ref tách pose/style/content/composition/lighting/wardrobe; ảnh trùng hash với ref không thể đồng thời làm identity. Pose chỉ xuất tọa độ thân người không có điểm đầu/mặt; style và nội dung đi dưới dạng mô tả/bảng màu. Việc trích xuất đặc trưng và ghi nhớ phản hồi chưa cập nhật trọng số mô hình, chưa có training GPU riêng.

## Chuyển dữ liệu và sao lưu

1. Mở [bản Sites](https://daily-gent-studio.rhythmicdill8.chatgpt.site) trên đúng trình duyệt đã dùng, chọn **Sao lưu studio**. Origin khác không thể đọc IndexedDB của nhau.
2. Đăng nhập bản Cloud, chọn **Nhập bản sao lưu**. Nhận legacy v1–v3 hoặc cloud v4. Kiểm tra định dạng, hash và vai trò trước khi áp dụng. Legacy nhập vào giữ ảnh và ghi chú, cần xác nhận lại identity/ảnh chuẩn.
3. Tạo/mở kho và phân tích các ảnh gốc đã xác nhận để có vector mã hóa. Giữ file backup đến khi Drive xác minh xong.

Cloud backup v4 chứa ảnh và vault ciphertext. Khi phục hồi backup cloud, app tải backup của bản nháp hiện tại trước khi thay dữ liệu trên thiết bị; kho khóa và đồng bộ qua revision hiện tại. Backup khác mật khẩu cần mở bằng mật khẩu gốc của backup.

## API và kiểm thử

Các API dữ liệu đều yêu cầu phiên đúng chủ. Cookie HttpOnly, SameSite=Lax, Secure trên HTTPS; thay đổi cần Origin đúng và CSRF token. OAuth có state dùng một lần và PKCE. `/api/health`, `/api/session` chỉ trả tình trạng cấu hình, không trả secret.

- `GET /auth/google`, `GET /auth/google/callback`, `POST /api/logout`
- `GET /api/dashboard`, `GET /api/workspace`
- `PUT /api/workspace` với `{requestId, baseRevision, workspace}`; 409 khi stale/reuse ID, 400 khi sai schema/vai trò/hash hoặc gửi embedding thô.
- `POST /api/media/:id` nhận bytes JPEG/PNG/WebP và `X-File-Name` encoded; `GET /api/media/:id` chỉ đọc asset đang thuộc workspace, xác minh SHA-256.

```sh
npm run check
npm test
npx playwright install chromium
npm run test:browser
# Linux có Chromium hệ thống:
CHROMIUM_PATH=/usr/bin/chromium npm run test:browser
npm run test:models
npm run test:pose
```

CI chạy syntax, unit/integration và browser bằng Drive giả lập có kiểm tra hợp đồng API. Các ca bao gồm sai chủ/CSRF/OAuth state, sai mật khẩu/AAD/ciphertext, cache không vector thô, locked metadata, quên vector, retry sau restart, offline, xung đột và import roles/hash. Kết nối Drive thật cần cấu hình OAuth và đăng nhập; được để lại cho bước sau theo lựa chọn của chủ studio.

## GitHub và vận hành

Giữ nguyên remote `origin` của Sites. Repo GitHub mới theo kế hoạch là private `deka210491-ui/daily-gent-studio`; tích hợp hiện tại không được phép tạo repository. Khi repo rỗng đã được tạo và cấp quyền ghi, chạy `npm run push:github` để push `main` qua remote `github`. Script xác minh đúng tài khoản, repo private và quyền push; không đổi remote Sites, không force push. Không commit `.env`, thư mục private, ảnh cá nhân, cache, upload hoặc khóa.

Magnific tiếp tục dùng workflow private phân vai có sẵn qua gói handoff; không gọi MCP trực tiếp. Ngoài ra, khi đặt `MAGNIFIC_API_KEY` trong môi trường, server gọi Magnific API chính thức (`api.magnific.com`) cho Upscaler Precision, Upscaler Creative và Flux 2 Pro với ảnh identity; mỗi tác vụ chỉ chạy sau khi chủ studio xác nhận chi phí, kết quả nhập về với vai trò generated. Xem `LOCAL_SETUP.md` để chạy trên máy cá nhân, kết nối Drive thật và bật API. TikTok hiện xuất file để duyệt và đăng thủ công.


## Nguồn mô hình và giấy phép

Human 3.3.6 (MIT) dùng BlazeFace, FaceMesh, HSE FaceRes và MoveNet Lightning; TensorFlow.js đi kèm dùng Apache-2.0. fflate 0.8.3 (MIT) dùng để xuất ZIP. Thư viện và model được ghim trong package-lock, phục vụ từ `dist/vendor` với giấy phép đi kèm, không tải model qua CDN khi chạy app.

Font chữ Be Vietnam Pro và Playfair Display (SIL OFL 1.1, subset latin/latin-ext/vietnamese) được tự phục vụ từ `dist/vendor/fonts`; CSP của app chỉ cho phép `'self'` nên không tải font từ Google Fonts khi chạy.

Nguồn: [Human models](https://github.com/vladmandic/human/wiki/Models), [Embedding](https://github.com/vladmandic/human/wiki/Embedding), [fflate](https://github.com/101arrowz/fflate). Ảnh mẫu chỉ để trải nghiệm bố cục, không phải nhân vật của người dùng.

[Hướng dẫn riêng tư trên Pages](https://chatgpt.com/space/page_e2d26f57d23881919ecd7001d017e973).
