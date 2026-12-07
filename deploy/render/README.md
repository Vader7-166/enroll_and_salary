# Deploy lên Render + Neon

- **Render** chạy một web service Docker (`deploy/render/Dockerfile`): NestJS phục vụ API ở `/api` **và** bản build React trên cùng origin, nên cookie phiên (`SameSite=Strict`, `Path=/api`) hoạt động mà không cần proxy.
- **Neon** chứa PostgreSQL 18 (project `snowy-lake-88911993`, branch `production`, database `neondb`). Free: 1 GB/project.
- Khi khởi động, container tự chạy `prisma migrate deploy` (đã áp dụng đủ thì không làm gì).

> Chỉ dùng dữ liệu mô phỏng. Gói free: Render ngủ sau ~15 phút không có request (lần mở đầu chờ ~1 phút), Neon tự tắt compute khi rảnh.

## 1. Database trên Neon

Repo đã được liên kết bằng `neon init` (`.neon`, `neon.ts`); `neon deploy` kéo chuỗi kết nối về máy. Các biến Neon nằm trong **`.env.local`** (git bỏ qua). Không để `DATABASE_URL` của Neon trong `.env` gốc: `demo:reset`, `demo:setup`, `demo:accounts`, `demo:flow` đọc `.env` gốc trước `backend/.env` và sẽ chạy thẳng vào Neon.

Dữ liệu hiện có trên Neon (nạp ngày 2026-12-07): bản sao CSDL demo local sau `demo:reset` + `demo:flow`, **chỉ giữ lịch sử chấm công/OT/lịch ca của NM-HD (Hải Dương)**; lịch sử của các nhà máy khác (đều ở kỳ OPEN, ~1 GB) bị bỏ để vừa hạn mức free. Dữ liệu nền (cơ cấu, 2.217 nhân sự, hợp đồng, tài khoản, audit log) giữ nguyên. Kết quả ~25 MB, 46/46 migration.

Nạp lại theo cùng cách: dump CSDL local → khôi phục vào một Postgres tạm → cắt theo khóa ngoại như `scripts/demo-reset.cjs` (gốc: kỳ công, lượt quẹt, file nhập, kế hoạch ca không thuộc NM-HD) → kiểm tra mọi khóa ngoại → `pg_restore --single-transaction` vào Neon bằng chuỗi **direct**.

## 2. Tạo service trên Render

1. <https://dashboard.render.com> → **New → Blueprint** → chọn repo `enroll_and_salary`, nhánh `hung`.
2. Điền 3 biến bí mật:

   | Biến | Giá trị |
   |---|---|
   | `DATABASE_URL` | giá trị `DATABASE_URL_UNPOOLED` trong `.env.local` (chuỗi **direct**, host không có `-pooler`), thêm `&connection_limit=5&connect_timeout=15&pool_timeout=15` |
   | `HR_DATA_KEY` | **đúng giá trị `HR_DATA_KEY` trong `.env` gốc** (khóa của docker compose). Dữ liệu trên Neon được mã hóa bằng khóa này; khóa khác thì app không đọc được hợp đồng/hồ sơ lương |
   | `WEB_ORIGINS` | URL công khai của service, ví dụ `https://hrtp.onrender.com` (không có `/` cuối) |

   Dùng chuỗi direct thay vì pooled: `DailyJobsService` giữ `pg_try_advisory_lock` theo session, không an toàn qua PgBouncer transaction mode. Một instance với `connection_limit=5` nằm thoải mái trong giới hạn kết nối direct của Neon.

3. **Apply**. Lần build đầu ~5–10 phút. Nếu tên `hrtp` đã có người dùng, Render thêm hậu tố vào URL: sửa `WEB_ORIGINS` cho khớp rồi **Manual Deploy**.
4. Kiểm tra: `https://<service>.onrender.com/api/health` trả `"status":"ok"`.

## 3. Tài khoản

Đăng nhập bằng các tài khoản demo có sẵn: `tt.hd1`, `tt.hd2`, `qd.hd`, `kt.hd` và Admin, mật khẩu như ở local (`DEMO_PASSWORD`, `ADMIN_PASSWORD`). Render không đặt `DEMO_PASSWORD` nên mật khẩu không hiện trên form đăng nhập; nhưng site công khai, nên đổi mật khẩu nếu chia sẻ link rộng.

Luồng demo tháng 12 (tạo kỳ GL-CC-2026-12-HD, sao chép lịch, nhập file máy chấm công `.local/demo-flow/may-cham-cong-NM-HD-*.csv`) làm trực tiếp trên giao diện như ở local.

## Cập nhật

`autoDeploy: true`: mỗi lần push lên nhánh đã chọn, Render tự build và deploy lại; migration mới tự chạy khi container khởi động.
