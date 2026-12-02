# Bàn giao kỹ thuật Daily Gent Studio

## Mục tiêu sản phẩm

Xây dựng thương hiệu cá nhân qua ảnh và video ngắn tiếng Việt, nam tính, old money sang trọng, chân thực. Nhân vật được gọi là **kd**. Có dashboard, workflow, thư viện ảnh/nhân vật, tách ảnh identity với pose/style/content, quản lý bản dựng và duyệt trước khi xuất. Các ảnh thật đã gửi trong cuộc trò chuyện không nằm trong gói mã nguồn; chủ studio cần nhập riêng khi sử dụng app.

## Tình trạng hiện tại

- Frontend cũ và backend cloud đã triển khai. Tạo kịch bản dựa trên mẫu biên tập, dựng video từ ảnh bằng Canvas/MediaRecorder; MP4/WebM tùy trình duyệt. Chưa tự đăng TikTok hay lấy trend thời gian thực.
- Character Memory dùng Human 3.3.6 / FaceRes để phát hiện và đối chiếu vector trên thiết bị. Pose dùng MoveNet Lightning không bật nhận diện mặt. Chưa training riêng hoặc cập nhật trọng số theo phản hồi.
- Vault browser: PBKDF2 SHA-256 600.000 vòng, AES-GCM-256, salt/IV ngẫu nhiên, AAD gắn profile/asset/model/revision/hash. Reload hoặc logout khóa kho. Kho khóa không xóa vector khi chỉ sửa metadata.
- Drive adapter và OAuth đã viết, có kiểm thử mock. Chủ studio đã chọn kết nối Drive thật ở bước sau; chưa có smoke test với tài khoản thật. Backend chưa cấu hình vẫn phục vụ trang setup và health check; không cung cấp workspace khi chưa xác thực.
- Magnific hiện là gói handoff kiểm tra vai trò rồi mở workflow private. `dist/magnific-config.js` giữ link/ID workflow hiện có. ChatGPT plugin không tự trở thành API credential trong app khác; không đánh dấu direct MCP là connected khi chưa có cơ chế runtime được xác minh.
- Kế hoạch GitHub: repo private `deka210491-ui/daily-gent-studio`. Lần tạo repo qua tích hợp bị từ chối; người dùng sẽ tạo repo. Chưa xác minh lại repo trong lần đóng gói này. `npm run push:github` kiểm tra đúng repo private và quyền ghi; cần checkout Git để chạy. ZIP không mang Git history/remotes.
- Bản Cloud trước dùng môi trường theo phiên, cổng 3000; hệ thống chưa trả URL preview khi kiểm tra gần nhất. Không coi localhost của Cloud hoặc link Sites cũ là link deploy backend mới.

## Bản đồ mã nguồn

| Thành phần | Vị trí |
| --- | --- |
| Điều hướng, dự án, Canvas/video, thư viện và backup legacy | `dist/app.js`, `dist/core.js` |
| Nhân vật, ảnh chuẩn, phản hồi, đối chiếu | `dist/character-studio.js`, `dist/character-core.js`, `dist/face-engine.js` |
| Vai trò ref, skeleton thân người, Magnific handoff | `dist/reference-core.js`, `dist/reference-library.js`, `dist/pose-engine.js`, `dist/magnific-adapter.js` |
| Đồng bộ browser, outbox, conflict và import backup v4 | `dist/cloud-storage.js` |
| Vault mã hóa và schema dùng chung | `dist/vault.js`, `dist/cloud-schema.js` |
| HTTP/OAuth/session/media API, entrypoint | `server/app.js`, `server/index.js` |
| Drive, commit theo revision, cache/token encryption | `server/drive.js`, `server/workspace.js`, `server/store.js`, `server/security.js` |
| CI, unit/integration, browser flows, model smoke scripts | `.github/workflows/ci.yml`, `tests/`, `scripts/` |

## Data flow và hợp đồng cần giữ

Frontend và API cùng origin. `/runtime.js` do backend trả cloud=true; bản static trả cờ cloud=false. Drive `workspace-v4.json` là bản chính, có `assets`, `brand`, `projects`, character state v2, vault ciphertext, revision/requestId. Assets có ID riêng, Drive file ID, SHA-256 và vai trò. SQLite/IndexedDB giữ cache và outbox, không phải kho chính.

Ảnh upload trước, metadata commit sau. Writer tuần tự trong một server; không chạy nhiều instance đồng thời cho cùng workspace. `requestId` giúp đối chiếu khi mất phản hồi, `baseRevision` trả 409 khi stale. Khi có conflict, giữ bản nháp; xuất bản nháp trước khi tải lại Drive. Không báo synced trước readback/hash verification.

API: `GET /api/health`, `GET /api/session`; `GET /auth/google`, `GET /auth/google/callback`; `POST /api/logout`; `GET /api/dashboard`; `GET/PUT /api/workspace`; `POST/GET /api/media/:id`. API dữ liệu yêu cầu đúng chủ, mutation yêu cầu CSRF và Origin phù hợp. Workspace PUT nhận `{requestId,baseRevision,workspace}`. Hạn mức hiện có: 12 MB/ảnh, 100 ảnh/workspace, 500 dự án.

Backup Sites v1–v3 cần nhập từ file vì origin khác không đọc được IndexedDB. Backup Cloud v4 có ảnh và ciphertext. Kiểm tra schema/hash/roles trước áp dụng; giữ nguồn cũ cho đến khi xác minh Drive. Không sao chép runtime SQLite hoặc token từ máy cũ vào Git.

## Cấu hình ở môi trường nhận

Node.js >=24; `npm ci` dùng lockfile. Không cần GPU hoặc OpenAI API key để chạy chức năng hiện có.

`.env.example` chứa tên biến. OAuth Web Client cần `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_BASE_URL`; Drive API bật, consent/test users phù hợp. Redirect URI = origin thực tế + `/auth/google/callback`. Scopes: `openid email https://www.googleapis.com/auth/drive.file`. `OWNER_EMAIL` giới hạn chủ studio. Nhập secret qua cấu hình bảo mật của môi trường, không qua source/chat.

`DAILY_GENT_DATA_DIR` giữ cache SQLite và server key mã hóa refresh token, nằm ngoài source control. Server key này không phải khóa giải mã khuôn mặt; mật khẩu kho chỉ ở RAM trình duyệt. Giữ dữ liệu runtime khi restart cùng máy. Máy mới có thể đăng nhập lại và phục hồi từ Drive.

## Việc Claude cần tiếp tục

1. Đọc code và chạy check/test từ app hiện có; giữ luồng duyệt, tiếng Việt, thẩm mỹ emerald/ivory và các tính năng đã có.
2. Chạy server, kiểm tra setup page và health endpoint; xử lý lỗi tái hiện được. Giữ trạng thái rõ ràng khi chưa cấu hình OAuth.
3. Hoàn tất deploy khi có nền tảng/URL thật và secret được chủ studio cấu hình; dùng owner auth hiện có. Chủ studio chọn Drive kết nối sau, nên không tạo bước đăng nhập bắt buộc cho kiểm thử offline.
4. Khi OAuth sẵn sàng, smoke test Drive thật: đúng chủ, upload/read/hash, commit/readback, reload, retry và conflict. Không thay bằng mock rồi tuyên bố đã kết nối.
5. Nếu tiếp tục tích hợp Magnific/generation/training, làm qua adapter riêng dựa trên khả năng và thông tin xác thực thật; giữ tách identity/ref và trạng thái chưa kết nối khi chưa đủ điều kiện. Không tự chạy tác vụ trả phí.
6. Bàn giao URL thực tế, lệnh chạy, thay đổi, kiểm thử và những phụ thuộc còn chờ; không viết lại toàn bộ framework chỉ để đổi công cụ build.

## Nghiệm thu

Syntax + unit/integration đạt; browser desktop/mobile đạt; đúng chủ mới đọc workspace; vector thô không đi server/cache; ref không học mặt; ciphertext giữ khi khóa; lỗi mật khẩu/tamper bị từ chối; retry sau restart không upload trùng; offline/quota giữ draft; conflict không ghi đè; app không báo connected/synced/trained khi chưa xác minh.

Model và ảnh mẫu trong `dist/vendor` / `dist/assets` được kèm để app chạy đủ chức năng. Giữ giấy phép đi kèm. Không có ảnh cá nhân hoặc vector thật của chủ studio trong gói này.

## Cập nhật 2026-12-02 (phiên Claude Code)

Mã nguồn nằm trong thư mục `daily-gent-studio/` của repo; CI chạy từ `.github/workflows/daily-gent.yml` ở gốc repo với `working-directory`. `MANIFEST.json` và `VERIFICATION.txt` mô tả gói bàn giao gốc tại commit `cb933b4`; hash trong đó không còn khớp với các file đã sửa dưới đây.

- **Font không tải được**: `style.css` import Google Fonts nhưng CSP `style-src 'self'` của server chặn, nên toàn bộ UI rơi về Arial/Georgia. Đã tự phục vụ font từ `dist/vendor/fonts` (Playfair Display + Be Vietnam Pro, có subset tiếng Việt; DM Sans trên Google Fonts không có subset vietnamese). Giấy phép OFL trong `licenses/FONTS-LICENSE.txt`.
- **Favicon 404** mỗi lần tải trang: thêm icon SVG inline trong `index.html`.
- **Drive adapter**: `call()` parse JSON trước khi kiểm tra body rỗng nên nhánh phục hồi manifest rỗng (ngắt giữa lần chạy đầu) không bao giờ chạy được và trả 500. Nay đọc bytes trước, body rỗng trả Buffer rỗng, JSON hỏng trả 502 `DRIVE_PARSE` không lộ dữ liệu nhà cung cấp.
- **API khi chưa cấu hình OAuth**: phiên chủ còn sống sau khi restart không có secret làm `/api/dashboard`, `PUT /api/workspace`, `/api/media/:id` ném TypeError (500 chung chung). Nay mọi route dữ liệu trả 503 `OAUTH_NOT_CONFIGURED`; `/api/logout` vẫn hoạt động.
- Thêm 2 test hồi quy trong `tests/cloud.test.js` (đã xác nhận fail trên code cũ, pass trên code mới).

Kiểm thử trên Node 24.22.3: `npm run check` đạt, 42/42 unit/integration đạt, 2/2 browser (Chromium hệ thống, desktop 1440 và mobile 390) đạt, crawl toàn bộ 12 trang điều hướng không có lỗi console/pageerror và không tràn ngang. Chưa có đích deploy công khai hoặc OAuth thật trong phiên này; Drive thật vẫn chờ chủ studio cấu hình.

## Cập nhật 2026-12-02 (lần 2): dashboard tối giản, Magnific API, hướng dẫn chạy trên PC

- **Dashboard**: bỏ banner ảnh stock và dải trend; còn tiêu đề, một dòng việc hôm nay, 4 chỉ số bấm được (Chờ duyệt, Sẵn sàng xuất, Ảnh cá nhân, Identity chờ xác nhận), nội dung gần đây và DNA thương hiệu.
- **Magnific API** (`server/magnific.js`, `dist/magnific-api.js`): adapter server-to-server theo tài liệu docs.magnific.com đọc ngày 2026-12-02. Route `GET /api/magnific/status`, `POST /api/magnific/jobs` (bắt buộc `confirmCharge:true`, CSRF, owner), `GET /api/magnific/jobs/:id` (polling), `GET /api/magnific/jobs/:id/result` (proxy ảnh, kiểm magic bytes), `POST /api/magnific/jobs/:id/imported`. Ba loại tác vụ: Upscaler Precision, Upscaler Creative, Flux 2 Pro ảnh identity. Chỉ ảnh chuẩn gốc đã xác nhận identity được gửi làm `input_image`; ảnh ref không bao giờ được gửi. Key chỉ nằm trong env, không xuất hiện trong response/log. Workflow Nano Banana riêng tư vẫn là handoff vì API công khai không expose flow đó.
- **LOCAL_SETUP.md**: chạy trên PC, cấu hình OAuth với `http://localhost:3000`, bật `MAGNIFIC_API_KEY`.
- 5 test mới trong `tests/magnific.test.js` (fetch giả lập; không gọi API thật). Tổng 47/47 unit/integration, 2/2 browser, crawl 12 trang không lỗi.
- Chưa kiểm thử với key Magnific thật và Drive thật: cần chủ studio cấu hình trên máy mình theo LOCAL_SETUP.md.
