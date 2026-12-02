# Rà soát luồng hoạt động 4 use case lõi

**Phạm vi:** bốn use case trọng tâm của HRTP — ghép công ca đêm bắc cầu, tính lương tự động
nhiều tầng, phát hành phiếu lương bảo mật, kiểm soát thay đổi và chậm trả lương.

**Phương pháp:** đọc tài liệu nghiệp vụ (04, 06, 10, 12, 13, 14, 17) → đối chiếu mã nguồn
`backend/src` → đối chiếu bộ kiểm thử `backend/test` → chạy thật các suite `verify:*` liên quan.
Mọi kết luận "đạt" trong tài liệu này đều dựa trên test chạy thật trên PostgreSQL thật, không mock.

> **Tài liệu này không phải biên bản nghiệm thu.** `verification_status` trong
> [manifest R1](../config/hrtp-release-r1.json) chỉ đổi qua `npm run acceptance:record` theo
> [19 §5.2](../19-pham-vi-ban-dau-va-ma-tran-nghiem-thu.md). Đây là bản rà soát kỹ thuật, nêu
> cái gì đã chứng minh được, cái gì chưa.

## Tóm tắt kết luận

| Use case | Phần lõi | Khoảng trống còn lại |
|---|---|---|
| 1. Ghép công ca đêm bắc cầu | **Đạt** | Không còn khoảng trống chặn; đã vá truy vết bằng chứng và bổ sung test |
| 2. Tính lương tự động nhiều tầng | **Đạt** | Làm tròn hardcode; chưa có kiểm tra vòng công thức; truy vết chưa phủ mọi loại dòng |
| 3. Phát hành phiếu lương bảo mật | **Đạt** | Chưa kiểm chứng được nhánh lỗi của xuất hàng loạt (cần fault injection) |
| 4. Kiểm soát thay đổi & chậm trả | **Đạt có điều kiện** | Phân quyền CSDL chưa thực hiện đúng `docs/10`; tính bất biến hiện dựa vào trigger + chuỗi băm |

---

## 1. UC1 — Ghép công ca đêm bắc cầu

**Yêu cầu:** ca C 22:00 → 06:00 hôm sau tính là **1 ngày công của ngày bắt đầu ca**; thiếu lượt
quẹt thì báo `ERR` và **không được tự suy ra** giờ còn thiếu.

### Hiện thực

| Hạng mục | Vị trí |
|---|---|
| Dựng cửa sổ ca, gán ngày công = ngày bắt đầu | [shifts.service.ts:191](../../backend/src/shifts/shifts.service.ts#L191) — `endAt = workDate + endTime + (crossesMidnight ? 1 ngày : 0)`, `workDate = ngày bắt đầu` |
| Ràng buộc cờ qua đêm | [shifts.service.ts:90](../../backend/src/shifts/shifts.service.ts#L90) — bắt buộc `crossesMidnight === (endTime <= startTime)` |
| Ghép vào–ra, gán ngày công | [attendance-engine.ts:310](../../backend/src/attendance/attendance-engine.ts#L310) — `workDate: schedule.workDate` |
| Thiếu quẹt → ERR | [attendance-engine.ts:307](../../backend/src/attendance/attendance-engine.ts#L307) — gắn `MISSING_IN`/`MISSING_OUT`, `status: "ERR"`, `workedMinutes: 0` |
| Không suy ra giờ ra | [attendance-engine.ts:312](../../backend/src/attendance/attendance-engine.ts#L312) — `checkOutAt` chỉ nhận timestamp quẹt thật, ngược lại `null`; `status` chỉ thành `OK` khi có đủ cả hai ([:316](../../backend/src/attendance/attendance-engine.ts#L316)) |
| Định tuyến kỳ theo ngày công, không theo giờ quẹt | [attendance.service.ts:302](../../backend/src/attendance/attendance.service.ts#L302) |

Khớp [docs 06 BR-18](../06-thuat-toan-cham-cong-va-tinh-luong.md) ("ngày_kết_thúc ← ngày_công + 1 nếu
CoQuaNgay", thiếu IN hoặc OUT → `ERR`, "không suy diễn giờ ra") và [docs 17](../17-vong-doi-ky-cong-va-ca-qua-ngay-chot.md)
("`work_date` = ngày bắt đầu ca đã duyệt").

### Bằng chứng kiểm thử

- **Tích hợp, ca C thật:** [attendance.test.cjs:93](../../backend/test/attendance.test.cjs#L93) — ca `PC`
  22:00–06:00 `crossesMidnight: true`; quẹt IN 10/10 21:58+22:02, OUT 11/10 06:00+06:04 → ngày công
  **10/10**, 480 phút đêm, đoạn giờ trải `['2026-10-10','2026-10-11']`.
- **Tích hợp, thiếu lượt ra trên ca C:** cùng test, nhân sự `MISSING` chỉ có quẹt IN ngày 12/10 →
  `ERR` + `MISSING_OUT` + `workedMinutes = 0` + `checkOutAt = null`.
- **Engine:** [attendance-engine.test.cjs:37](../../backend/test/attendance-engine.test.cjs#L37) ca 22:00–06:00
  toàn bộ là giờ đêm và ngày công thuộc ngày bắt đầu; [:82](../../backend/test/attendance-engine.test.cjs#L82)
  thiếu quẹt ra → `ERR` không suy giờ ra; test mới bổ sung cho `MISSING_IN` trên ca qua đêm.

### Phát hiện và xử lý

1. **Bằng chứng nghiệm thu trỏ sai mẫu (đã vá).** `acceptance-map.json` map TC-A03 — *"Ca C thiếu
   lượt ra → ERR"* — vào test engine `reports missing and absent shifts`, nhưng test đó dùng
   `schedule()` mặc định `02:00Z–10:00Z`, tức **ca ngày 09:00–17:00 giờ Việt Nam**, không phải ca C.
   Bằng chứng ca C thật nằm ở `attendance.test.cjs` nhưng không được map. Đã bổ sung hai tham chiếu
   đúng vào TC-A03 và giữ lại tham chiếu cũ (nó vẫn chứng minh quy tắc ở mức engine).
2. **Test engine ca đêm không khẳng định quyền sở hữu ngày công (đã vá).** Test 22:00–06:00 kiểm tra
   số phút nhưng không assert `workDate`; việc gán ngày chỉ được chứng minh ở tầng tích hợp. Đã thêm
   `assert.equal(paid.workDate, '2026-10-02')`.
3. **Thiếu ca `MISSING_IN` trên ca qua đêm (đã vá).** Trước đây chỉ có `MISSING_OUT`. Đã thêm test
   engine cho ca 22:00–06:00 chỉ có quẹt ra → `ERR` + `MISSING_IN`, `checkInAt = null`, ngày công
   vẫn thuộc ngày bắt đầu.
4. **Chưa phủ (ghi nhận):** ca C vắt sang ngày lễ / ngày nghỉ tuần ở tầng engine, và `INVALID_PAIR`
   trên ca C. `crossesMidnight` không được truyền vào engine — engine tin vào `startAt/endAt` do
   `shifts.service.ts` dựng; nếu một lịch được tạo ngoài đường đó thì không có bất biến nào chặn
   `endAt <= startAt`.

---

## 2. UC2 — Tính lương tự động nhiều tầng

**Yêu cầu:** pipeline gồm lương tối thiểu vùng, ma trận OT (kể cả OT đêm), bảo hiểm, TNCN; chạy lại
cho kết quả **giống hệt**; mỗi con số **truy ngược được về công thức và lượt quẹt gốc**.

### Hiện thực

Điều phối tại [payroll-engine.ts:338](../../backend/src/payroll/payroll-engine.ts#L338) `calculateEmployee`,
đúng thứ tự [docs 06 §6.2](../06-thuat-toan-cham-cong-va-tinh-luong.md):
kiểm tra đầu vào → lương chính → OT + phụ cấp đêm → thưởng/phúc lợi → gross → BHXH/BHYT/BHTN →
bóc tách miễn thuế → TNCN → khấu trừ → điều chỉnh → thực lĩnh.

**Idempotent — đạt:**
- `contextHash` băm toàn bộ nguồn trước khi tính: [payroll-engine.ts:298](../../backend/src/payroll/payroll-engine.ts#L298).
- Ghi đè thay vì cộng dồn: [payroll.service.ts:315](../../backend/src/payroll/payroll.service.ts#L315) (`deleteMany` rồi `create`).
- Chặn chạy trùng bằng partial unique index `status='RUNNING'`: migration `20261026140000_payroll_engine`.
- Đối chiếu snapshot lúc khóa, lệch thì chặn duyệt: [payroll-approval.service.ts:133](../../backend/src/payroll/payroll-approval.service.ts#L133) → `PAYROLL_SOURCE_CHANGED`.

**Không hardcode giá trị pháp lý — đạt (có một ngoại lệ, xem bên dưới):**
lương tối thiểu vùng tra theo `MIN_WAGE_MONTH_<vùng>` ([payroll.service.ts:216](../../backend/src/payroll/payroll.service.ts#L216)),
hệ số OT tra theo `RATE_PARAMETER_CODES` và **từ chối chạy nếu thiếu tham số**
([overtime-pay.service.ts:61](../../backend/src/overtime-pay/overtime-pay.service.ts#L61)). Không có hằng số
150/200/270 trong mã nguồn.

**Truy vết — đạt cho dòng lương chính và OT:** `trace()`
([payroll.service.ts:460](../../backend/src/payroll/payroll.service.ts#L460)) trả về số tiền đã giải mã,
công thức/biến/tham số, danh sách nguồn, và các ngày công kèm **lượt quẹt gốc**.

### Bằng chứng kiểm thử

- Chạy lại giống hệt: [payroll-run.test.cjs:205](../../backend/test/payroll-run.test.cjs#L205) — cùng
  `sourceHash`, cùng dòng và số tiền sau hai lần chạy, không nhân bản sổ khấu trừ.
- Truy về lượt quẹt gốc: [payroll-run.test.cjs:183](../../backend/test/payroll-run.test.cjs#L183) cho dòng OT,
  và phần bổ sung trong lần rà soát này cho **dòng lương chính** (trước đây chỉ dòng OT truy được).
- Lệch nguồn sau duyệt: `payroll-lock.test.cjs`. Hệ số OT đêm: `overtime-pay-engine.test.cjs`.

### Phát hiện và xử lý

1. **Hằng số pháp lý trong mã (đã vá).** [social-insurance.service.ts](../../backend/src/social-insurance/social-insurance.service.ts)
   dùng `Number(threshold?.value ?? 14)` cho ngưỡng 14 ngày nghỉ không lương (BR-49): khi thiếu tham
   số, hệ thống **âm thầm** tính bằng 14 thay vì báo thiếu — trái nguyên tắc "không hardcode giá trị
   pháp lý" và khác cách `MIN_WAGE_MONTH` được xử lý ngay bên dưới (đưa vào danh sách thiếu). Đã sửa
   thành báo thiếu tham số và để CP-07 chặn tháng đó. Tham số này đã có sẵn trong seed (migration
   `20261026120000_social_insurance`) nên không ảnh hưởng dữ liệu hiện có.

   Đáng lưu ý về cách vá: thay hằng số 14 bằng `0` thì **sai nặng hơn** — ngưỡng 0 khiến mọi người
   lao động bị xem là nghỉ không lương quá ngưỡng, tức không thuộc diện đóng, và hệ thống trả về
   khoản đóng bằng 0 một cách tự tin thay vì báo lỗi. Bản vá dùng ngưỡng "không bao giờ miễn" để
   giữ người lao động trong diện đóng, nhờ đó CP-07 chặn lại đúng như khi thiếu bất kỳ căn cứ nào
   khác. Test đi kèm khẳng định cả ba điều: tham số rỗng, tháng bị báo thiếu, và **không** phát sinh
   lý do miễn đóng theo một ngưỡng không ai khai báo.
2. **Truy vết dòng lương chính (hoàn thiện trong lần rà soát này).** Trước đây `trace()` chỉ đọc
   `trace.buckets` nên chỉ dòng OT/đêm mới liên kết được tới ngày công và lượt quẹt; dòng lương chính
   trả về danh sách rỗng, tức chưa đáp ứng "mỗi con số truy ngược về lượt quẹt gốc". Nay đọc thêm
   `trace.segments`, kẹp vào kỳ lương và gộp cả quẹt vào/ra của ngày công.
3. **Chưa xử lý — làm tròn hardcode.** [docs 06](../06-thuat-toan-cham-cong-va-tinh-luong.md) yêu cầu
   chính sách làm tròn cấu hình được, nhưng mã nguồn cố định `scale: 0` ở cả `payroll.service.ts` và
   `social-insurance.service.ts`, không đọc tham số. **Khuyến nghị:** đưa vào tham số pháp lý; chưa
   sửa trong lần này vì chạm toàn bộ số học tiền lương.
4. **Chưa xử lý — không có kiểm tra vòng công thức.** [docs 06 §6.3](../06-thuat-toan-cham-cong-va-tinh-luong.md)
   mô tả đồ thị phụ thuộc và lỗi `FORMULA_CYCLE_DETECTED`; tìm toàn bộ `backend/src` không có nơi nào
   dựng đồ thị, sắp xếp tô-pô hay phát mã lỗi đó. README đang mô tả tính năng này là đã có.
   **Khuyến nghị:** hoặc hiện thực, hoặc sửa README cho khớp thực tế.
5. **Chưa xử lý — truy vết chưa phủ mọi loại dòng.** Dòng lương chính lấy từ đầu vào đã xác nhận
   (sản phẩm/khoán/hoa hồng/P1–P3) không có `segments` lẫn `buckets`, nên `attendance` vẫn rỗng;
   tương tự các dòng phụ cấp, thưởng, phúc lợi, thuế, bảo hiểm.

---

## 3. UC3 — Phát hành phiếu lương bảo mật

**Yêu cầu:** mỗi người một PDF có mật khẩu; **mỗi lần xuất đều ghi log**.

### Hiện thực

| Hạng mục | Vị trí |
|---|---|
| Quy tắc mật khẩu lấy từ tham số, thiếu thì chặn | [payslips.service.ts:30](../../backend/src/payroll-output/payslips.service.ts#L30) — `PAYSLIP_PASSWORD_RULE` |
| Sinh mật khẩu từ mã NV / CCCD / ngày sinh | [payslip-renderer.ts:62](../../backend/src/payroll-output/payslip-renderer.ts#L62) |
| Mã hóa PDF AES-256, cấm sửa/sao chép | [payslip-renderer.ts:91](../../backend/src/payroll-output/payslip-renderer.ts#L91) — `pdfVersion: "1.7ext3"`, `ownerPassword` ngẫu nhiên 24 byte |
| **Không lưu mật khẩu** | Chỉ lưu `fileHash`/`snapshotHash`; dữ liệu nguồn giải mã chỉ nằm trong RAM ([payslips.service.ts:36](../../backend/src/payroll-output/payslips.service.ts#L36)) |
| Gói ZIP hàng loạt mã hóa trên đĩa, tải một lần | [payslips.service.ts:202](../../backend/src/payroll-output/payslips.service.ts#L202) — đối chiếu hash, xóa file sau khi tải |

**Ghi log mỗi lần xuất:** bản in `PRINT_PAYSLIP` ([:86](../../backend/src/payroll-output/payslips.service.ts#L86));
xuất lẻ `EXPORT_PAYSLIP` SUCCESS ([:100](../../backend/src/payroll-output/payslips.service.ts#L100)) và
FAILED ([:107](../../backend/src/payroll-output/payslips.service.ts#L107)); xuất hàng loạt `START`
([:126](../../backend/src/payroll-output/payslips.service.ts#L126)), `EXPORT_PAYSLIPS_BULK` SUCCESS
([:162](../../backend/src/payroll-output/payslips.service.ts#L162)) và FAILED
([:168](../../backend/src/payroll-output/payslips.service.ts#L168)), `DOWNLOAD` ([:218](../../backend/src/payroll-output/payslips.service.ts#L218)).

### Phát hiện và xử lý

1. **Xuất hàng loạt thất bại không ghi log (đã vá).** Trước đây nhánh lỗi của `runExport` chỉ cập nhật
   trạng thái `FAILED` rồi ném lại, **không ghi audit** — vi phạm trực tiếp yêu cầu "mỗi lần xuất đều
   ghi log", và đúng vào tình huống cần vết nhất. Nay nhánh lỗi ghi `EXPORT_PAYSLIPS_BULK` /
   `result: "FAILED"` trong cùng một giao dịch với việc đổi trạng thái.
2. **Toàn bộ audit của xuất phiếu lương chưa có test (đã vá).** Trước lần rà soát này, không một test
   nào kiểm tra audit `payslip_export` hay nhánh FAILED của xuất lẻ. Đã bổ sung kiểm tra cho
   `START` / `EXPORT_PAYSLIPS_BULK` SUCCESS / `DOWNLOAD` và cho `EXPORT_PAYSLIP` FAILED.
3. **Chưa xử lý — nhánh lỗi của xuất hàng loạt vẫn chưa có test.** Nhánh này chỉ kích hoạt khi hạ tầng
   hỏng (mất snapshot, lỗi ghi đĩa). Dự án chủ trương test tích hợp thật, không mock, nên không có
   đường kích hoạt xác định qua HTTP. **Khuyến nghị:** bổ sung cơ chế fault injection riêng cho test
   nếu muốn phủ.
4. **Chưa xử lý — chưa chứng minh mật khẩu mở được file.** Test hiện chỉ khẳng định PDF *có* chuỗi
   `/AESV3`, chưa từng thử mở bằng đúng mật khẩu kỳ vọng. Dự án không có thư viện đọc PDF và ghim
   phiên bản chính xác (`save-exact=true`), nên không thêm phụ thuộc mới trong lần này.
5. **Chưa xử lý — lỗi từng file trong lô không sinh audit riêng** (chỉ ghi vào bảng `payslip` và CSV
   lỗi); tên hành động `START`/`DOWNLOAD` không mang tiền tố thực thể nên khó tra cứu theo hành động.

---

## 4. UC4 — Kiểm soát thay đổi và chậm trả lương

**Yêu cầu:** nhật ký kiểm toán **không ai sửa được, kể cả Admin**; trả lương chậm quá **15 ngày** thì
hệ thống **tự tính tiền đền bù**.

### 4.1. Tính bất biến của nhật ký — ba lớp

| Lớp | Vị trí | Trạng thái |
|---|---|---|
| Trigger CSDL | migration `20261017170100_foundation_integrity` — `reject_audit_mutation()` raise `AUDIT_LOG_APPEND_ONLY`, chặn UPDATE/DELETE/TRUNCATE | Có |
| Tầng ứng dụng | [audit.service.ts:46](../../backend/src/audit/audit.service.ts#L46) chỉ `create`; không có API sửa/xóa; tìm toàn `backend/src` không có `auditLog.update/delete/upsert` | Có |
| Chuỗi băm | [audit.service.ts:50](../../backend/src/audit/audit.service.ts#L50) — advisory lock nối tiếp, `prevHash` = hash bản trước; kiểm tra toàn vẹn định kỳ và thủ công tại [audit-search.service.ts:119](../../backend/src/audit/audit-search.service.ts#L119), phát `CHAIN_BROKEN`/`HASH_MISMATCH` và thông báo cho AD | Có |

**Phát hiện quan trọng — chưa xử lý.** [docs 10](../10-phan-quyen-va-bao-mat.md) yêu cầu *"tài khoản ứng
dụng chỉ có INSERT và SELECT"* trên bảng nhật ký, nhưng **không migration nào có `GRANT` hay
`CREATE ROLE`**; `REVOKE ... FROM PUBLIC` không ràng buộc chủ sở hữu bảng. Chính bộ test hiện có chứng
minh điều này: nó **tự tắt được trigger** bằng `ALTER TABLE ... DISABLE TRIGGER` rồi sửa một dòng nhật
ký ([audit-search.test.cjs:79](../../backend/test/audit-search.test.cjs#L79)).

Nghĩa là mệnh đề *"không ai sửa được, kể cả Admin"* hiện được bảo đảm bằng **trigger + phát hiện qua
chuỗi băm**, chứ không bằng phân quyền CSDL. Ai có quyền kết nối bằng tài khoản ứng dụng vẫn tắt được
trigger; bù lại, mọi can thiệp đều bị kiểm tra toàn vẹn phát hiện. **Khuyến nghị:** tách vai trò CSDL
riêng cho ứng dụng với đúng `INSERT`/`SELECT` trên `audit_log`, chủ sở hữu bảng là vai trò migration
khác. Chưa thực hiện trong lần này vì chạm hạ tầng triển khai và CI.

### 4.2. Đền bù chậm trả quá 15 ngày — đạt

Tại [salary-payments.service.ts:184](../../backend/src/payroll-output/salary-payments.service.ts#L184) `markPaid`,
chạy trong giao dịch `Serializable`:

- Ngưỡng lấy từ tham số `LATE_PAYMENT_GRACE_DAYS` (mặc định 15) và lãi suất `LATE_PAYMENT_RATE`;
  **thiếu lãi suất thì chặn** (`LATE_PAYMENT_RATE_MISSING`).
- Số ngày chậm tính theo từng dòng so với hạn chi của kỳ; vượt ngưỡng →
  `số tiền × số ngày chậm × lãi suất ÷ 365`, làm tròn `ROUND_HALF_UP`.
- Ghi `payrollAdjustment` loại `LATE_PAYMENT_COMPENSATION` trạng thái `CONFIRMED`, giữ `originPayrollPeriodId`
  là kỳ gốc kèm diễn giải đầy đủ công thức; khoản này được đưa vào **kỳ lương mở kế tiếp**.
- Chậm nhưng **chưa quá** ngưỡng: chỉ cảnh báo, không phát sinh đền bù.

**Bằng chứng:** [payroll-output.test.cjs:266](../../backend/test/payroll-output.test.cjs#L266) — chậm 20 ngày,
công thức khớp; [:279](../../backend/test/payroll-output.test.cjs#L279) — khoản đền bù nằm ở kỳ sau nhưng
ghi rõ kỳ gốc, chậm 3 ngày chỉ cảnh báo, bản ghi điều chỉnh bất biến.

### Phát hiện và xử lý

1. **Kỳ lương thiếu hạn chi làm hỏng việc ghi nhận chi (đã vá mã, chưa có test).** `markPaid` dùng
   `item.payrollPeriod.expectedPaymentDate!` trong khi schema cho phép `null`. Kỳ nào thiếu hạn chi sẽ
   làm cả thao tác ghi ngày chi đổ vỡ bằng lỗi kỹ thuật thay vì một lỗi nghiệp vụ rõ ràng, ngay trên
   đường tính tiền đền bù. Đã thêm kiểm tra và trả mã lỗi `PAYMENT_DUE_DATE_MISSING`.

   **Chưa phủ được bằng test, nêu rõ lý do:** đã thử dựng kịch bản bằng cách gỡ hạn chi của một kỳ
   đang có, nhưng CSDL từ chối — trigger `"Payroll period identity is immutable and may only lock once"`
   khiến danh tính kỳ lương, gồm cả hạn chi, bất biến sau khi tạo. Hệ quả đáng chú ý: rủi ro thật
   **không** nằm ở việc hạn chi bị xóa về sau, mà ở kỳ lương được **tạo ra ngay từ đầu** không có hạn
   chi (schema cho phép `null`). Muốn phủ bằng test thì phải dựng trọn một kỳ như vậy rồi chạy hết
   chuỗi tính → duyệt → khóa → lập lô chi; đã không làm trong lần này để tránh kéo dài thời gian chạy
   của suite. **Khuyến nghị:** hoặc bắt buộc `expectedPaymentDate` ngay khi tạo kỳ lương, hoặc bổ sung
   kịch bản test nói trên.
2. **Chưa xử lý — lệch căn cứ pháp lý giữa tài liệu và seed.** [docs 14](../14-user-story-va-tieu-chi-nghiem-thu.md)
   mô tả lãi suất là *"không kỳ hạn cao nhất của 4 NHTM Nhà nước"*, còn seed migration ghi căn cứ là
   *"huy động tiền gửi kỳ hạn 1 tháng"*. Đây là khác biệt về căn cứ pháp lý, cần người có thẩm quyền
   quyết định, không phải lỗi mã nguồn.

---

## 5. Thay đổi kèm theo bản rà soát

| Use case | Thay đổi | Loại |
|---|---|---|
| 1 | TC-A03 trong `acceptance-map.json` trỏ về bằng chứng ca C thật | Sửa truy vết nghiệm thu |
| 1 | Test engine: ngày công ca 22:00–06:00 thuộc ngày bắt đầu; `MISSING_IN` trên ca qua đêm | Thêm test |
| 2 | `trace()` cho dòng lương chính liên kết tới ngày công và lượt quẹt gốc | Sửa mã + test |
| 2 | Bỏ hằng số pháp lý `?? 14`, báo thiếu tham số thay vì âm thầm thay thế | Sửa mã + test |
| 3 | Ghi audit khi xuất phiếu lương hàng loạt **thất bại** | Sửa mã |
| 3 | Test cho audit xuất phiếu lương (`START`, `BULK` SUCCESS, `DOWNLOAD`, xuất lẻ FAILED) | Thêm test |
| 4 | Báo lỗi nghiệp vụ khi kỳ lương thiếu hạn chi | Sửa mã (chưa phủ test, xem §4) |
| — | `record-acceptance.test.cjs` đọc manifest bằng UTF-8 (xem bên dưới) | Sửa test |

**Phát hiện ngoài phạm vi bốn use case.** Trong lúc chạy kiểm chứng, `verify:acceptance-tools` đỏ ở
ca *"Real evidence records PASS, FAIL, BLOCKED…"*. Đã xác minh lỗi này **có sẵn trên cây code sạch**,
không do bản rà soát gây ra: bước kiểm tra cuối gọi `python3` mở manifest mà không chỉ định mã hóa,
nên trên máy có locale không phải UTF-8 (Windows) Python dùng cp1252 và vỡ khi gặp tiếng Việt
(`UnicodeDecodeError: 'charmap' codec can't decode byte 0x81`). CI chạy Ubuntu nên mặc định UTF-8 và
không lộ lỗi. Đã sửa bằng `open(..., encoding='utf-8')`; đây là sửa trong test, không đổi hành vi hệ thống.

## 6. Khoảng trống còn lại — khuyến nghị

Xếp theo mức độ ưu tiên:

1. **Phân quyền CSDL cho nhật ký kiểm toán (UC4).** Ảnh hưởng trực tiếp tới mệnh đề "kể cả Admin".
2. **Chính sách làm tròn cấu hình được (UC2).** Đang hardcode `scale: 0`, trái tài liệu 06.
3. **Kiểm tra vòng công thức `FORMULA_CYCLE_DETECTED` (UC2).** Tài liệu và README mô tả là đã có.
4. **Truy vết cho các loại dòng lương còn lại (UC2).**
5. **Kiểm chứng mật khẩu PDF mở được và nhánh lỗi xuất hàng loạt (UC3).** Cần thư viện đọc PDF và cơ
   chế fault injection cho test.
6. **Ca C vắt ngày lễ / ngày nghỉ tuần ở tầng engine, `INVALID_PAIR` trên ca C (UC1).**

## 7. Kết quả chạy kiểm chứng

Chạy trên Node 22.16.0 và PostgreSQL 18.3 thật (mỗi suite tự dựng một database cách ly), tại thời
điểm lập bản rà soát này:

| Lệnh | Use case | Kết quả |
|---|---|---|
| `npm run typecheck` | — | Đạt |
| `npm run lint:compliance` | — | Đạt, 0 phát hiện |
| `npm run verify:attendance` | UC1 | 25/25 |
| `npm run verify:shifts` | UC1 | 21/21 |
| `npm run verify:payroll` | UC2 | 25/25 |
| `npm run verify:social-insurance` | UC2 | 15/15 |
| `npm run verify:payroll-output` | UC3, UC4 | 10/10 |
| `npm run verify:audit` | UC4 | 7/7 |
| `npm run verify:acceptance-tools` | tính hợp lệ của `acceptance-map` | 6/6 |

Các suite này tương ứng với những nhóm `verify` mà CI chạy cho vùng mã bị tác động
(`attendance`, `payroll`, `foundation`). Chạy lại bằng đúng các lệnh trong bảng.
