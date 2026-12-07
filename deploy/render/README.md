# Deploy lên Render + Neon

- **Render** chạy một web service Docker (`deploy/render/Dockerfile`): NestJS phục vụ API ở `/api` **và** bản build React trên cùng origin, nên cookie phiên (`SameSite=Strict`, `Path=/api`) hoạt động mà không cần proxy.
- **Neon** chứa PostgreSQL (free: 1 GB/project, Postgres 18).
- Khi khởi động, container tự chạy `prisma migrate deploy`.

> Chỉ dùng dữ liệu mô phỏng. Gói free: Render ngủ sau ~15 phút không có request (lần mở đầu chờ ~1 phút), Neon tự tắt compute khi rảnh.

## 1. Tạo database trên Neon

1. Vào <https://console.neon.tech> → **New project**: Postgres **18**, region **AWS Asia Pacific (Singapore)** (cùng vùng với Render), database tên `hrtp`.
2. **Connect** → tắt **Connection pooling** → copy chuỗi kết nối **direct** (host không có `-pooler`).
3. Thêm tham số Prisma vào cuối chuỗi:

   ```
   postgresql://USER:PASS@ep-xxx.ap-southeast-1.aws.neon.tech/hrtp?sslmode=require&connection_limit=5&connect_timeout=15&pool_timeout=15
   ```

## 2. Tạo service trên Render

1. Push nhánh có `render.yaml` lên GitHub.
2. <https://dashboard.render.com> → **New → Blueprint** → chọn repo `enroll_and_salary`, nhánh vừa push.
3. Điền 3 biến bí mật:

   | Biến | Giá trị |
   |---|---|
   | `DATABASE_URL` | chuỗi Neon ở bước 1 |
   | `HR_DATA_KEY` | `openssl rand -base64 32` — **lưu lại**, mất khóa là không giải mã được hợp đồng/hồ sơ lương |
   | `WEB_ORIGINS` | URL công khai của service, ví dụ `https://hrtp.onrender.com` (không có `/` cuối) |

4. **Apply**. Lần build đầu mất ~5–10 phút. Nếu tên `hrtp` đã có người dùng, Render thêm hậu tố vào URL: sửa `WEB_ORIGINS` cho khớp rồi **Manual Deploy**.
5. Kiểm tra: `https://<service>.onrender.com/api/health` trả `"status":"ok"`.

## 3. Nạp dữ liệu demo và tài khoản Admin (chạy một lần từ máy local)

Seed chỉ chạy khi được cho phép rõ ràng (`SEED_ALLOW_ISOLATED=true` và `SEED_DB_HOST` trùng host trong URL):

```bash
docker build -f deploy/render/Dockerfile -t hrtp-render .
NEON_URL='postgresql://USER:PASS@ep-xxx.ap-southeast-1.aws.neon.tech/hrtp?sslmode=require&connect_timeout=15'
docker run --rm \
  -e DATABASE_URL="$NEON_URL" \
  -e HR_DATA_KEY='<cùng HR_DATA_KEY đã đặt trên Render>' \
  -e SEED_ALLOW_ISOLATED=true -e SEED_DB_HOST=ep-xxx.ap-southeast-1.aws.neon.tech \
  -e SEED_ADMIN_USERNAME=admin -e SEED_ADMIN_PASSWORD='<≥12 ký tự, hoa, thường, số, ký tự đặc biệt>' \
  hrtp-render node prisma/seed.cjs
```

Seed tạo 4 cơ sở, ~2.200 nhân viên và tài khoản Admin (~18 MB). Đăng nhập bằng Admin rồi tạo tài khoản TT/QĐ/KT trong giao diện.

**Lịch sử chấm công:** mỗi tháng lịch sử ~250 MB, nên trên Neon free chỉ nên nạp 1–2 tháng (nhập tệp chấm công qua giao diện hoặc API). Không chép nguyên DB local (~1,1 GB, vượt hạn mức 1 GB).

## Cập nhật

`autoDeploy: true`: mỗi lần push lên nhánh đã chọn, Render tự build và deploy lại; migration mới tự chạy khi container khởi động.
