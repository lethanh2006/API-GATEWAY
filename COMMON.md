# Đọc luồng Gateway

`main.ts` tạo ứng dụng, validation, Swagger và proxy Socket.IO. `app.module.ts`
ghép các module nghiệp vụ; `core/core.module.ts` đăng ký middleware và filter
dùng chung. Controller/service nghiệp vụ nằm trong `modules/<tên>/`.

Luồng HTTP:

1. `common/middleware/request-id.middleware.ts` tạo `request_id` và log context.
2. `request-outcome.middleware.ts` ghi kết quả lỗi/thời gian khi request kết thúc;
   `rate-limit.middleware.ts` kiểm tra giới hạn request.
3. `common/guards/jwt-auth.guard.ts` bỏ qua route `@Public()` hoặc chạy
   `common/security/jwt.strategy.ts` để xác thực JWT và introspect tại Auth. Thiếu
   token trả 401 `AUTH_REQUIRED`, token sai hoặc hết hạn trả 401 `TOKEN_INVALID`; Auth
   từ chối thì mã của Auth (`ACCOUNT_DELETED`, …) đi nguyên ra; Auth không trả lời là
   502 `UPSTREAM_UNAVAILABLE`, không phải 401.
4. `common/guards/roles.guard.ts` kiểm tra role được khai báo bằng `@Roles()`.
5. Controller nhận DTO và chỉ chuyển `req.user` (`AuthenticatedRequest`) cho service.
   Service của từng module gọi upstream qua `common/http/upstream-client.ts`
   (`UpstreamClient`): thêm `x-request-id`, ký danh tính bằng
   `common/security/internal-request-signature.service.ts`, đo `upstreamMs` và đổi
   lỗi upstream sang định dạng lỗi của Gateway. `common/http/upstream-http.module.ts`
   cấp `HttpService` (timeout, không theo redirect).
6. `common/filters/global-exception.filter.ts` trả mọi lỗi dạng
   `{ statusCode, code, message, requestId }`. Lỗi do chính Gateway quyết định là
   `AppException` với mã trong `common/errors/error-codes.ts`; lỗi upstream giữ mã của
   service đó; 404 của router Nest bị thay thông báo để không lộ đường dẫn.
   `common/logging/logger.ts` ghi JSON và flush log khi ứng dụng dừng.

Module nhiều tài nguyên tách controller theo tài nguyên, cùng prefix với upstream:
`canteen-{menu,order,review,table,category}.controller.ts` và
`workschedule-{schedule,attendance,policy,request}.controller.ts`; chúng dùng chung
một service. Route, guard, role và Swagger không đổi khi tách.

Dữ liệu của nhiều service được ghép ở Gateway, không chép sang nhau:
`modules/user/user.service.ts` ghép username (User) với email, vai trò (Auth). Service
nào chỉ lưu id người dùng thì Gateway đọc service đó song song với danh bạ của
`UserService.directoryById`, giữ nguyên id và thêm người vào một trường riêng (`null`
khi chưa có hồ sơ): `employee` ở các danh sách quản lý của Workschedule, `creator` và
`assignee` ở Todo, `partner` ở Chat. User hoặc Auth lỗi thì request lỗi theo lỗi đó
(502 `UPSTREAM_UNAVAILABLE` khi không trả lời), không trả dữ liệu thiếu người.

`config/` chứa kiểm tra cấu hình; `decorators/` chứa metadata route; `enums/`
chứa role; `errors/` chứa danh mục mã lỗi; `interfaces/` chỉ chứa kiểu request. Các thư mục chỉ xuất hiện khi có
file thực sự dùng. Test nằm cạnh phần được kiểm tra, không tạo file `index.ts`
hay lớp chuyển tiếp chỉ để đổi tên import.

Gateway dùng metadata role `role`; các service có thể dùng `roles` hoặc key khác.
Không đổi các key, thứ tự middleware/guard, chữ ký nội bộ, DTO, HTTP status hay
response để ép mọi service có cùng triển khai. Luồng Socket.IO vẫn do Chat xử lý.

Từ repo này, chạy `npm run lint`, `npm run format:check` và `npm test`.
`npm test` gồm build và toàn bộ test Gateway.
