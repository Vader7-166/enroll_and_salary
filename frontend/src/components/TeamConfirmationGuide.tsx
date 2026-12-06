import { Button, Tag, Typography } from "antd";
import type { AuthUser } from "../api/hrtp";
import type { TeamConfirmationIssue, TeamConfirmationReview } from "../api/attendance-confirmations";
import { formatMinutes } from "../format";
import { FLAG_LABELS, LARGE_UNAPPROVED_MINUTES, isLargeUnapproved, partitionIssues } from "./IssueBuckets";

const { Text } = Typography;

export type GuideTarget = "daily" | "raw" | "overtime" | "corrections";
type Owner = "TT" | "QD" | "AD" | "TT_QD" | "NONE";

interface Guide {
  title: string;
  owner: Owner;
  /** Các bước làm, viết cho người dùng nghiệp vụ; {until} được thay bằng hạn thu dữ liệu. */
  steps: string[];
  target?: GuideTarget;
  button?: string;
}

/** Hướng dẫn xử lý từng loại việc chặn xác nhận tổ, theo thứ tự nên làm. */
const GUIDES: Record<string, Guide> = {
  NO_SCHEDULES: { title: "Tổ chưa có lịch ca được duyệt", owner: "TT_QD", steps: ["Vào menu Ca & phân ca, lập lịch phân ca cho tổ trong kỳ và gửi duyệt.", "Quản đốc duyệt lịch.", "Quay lại đây và bấm Tải lại."] },
  UNEXPLAINED_ERROR: { title: "Ngày công bị lỗi, chưa có giải trình", owner: "TT", target: "corrections", button: "Mở Giải trình", steps: [
    "Thường do quên quẹt vào hoặc quẹt ra. Mở tab Giải trình, bấm Lập giải trình.",
    "Chọn người và ngày bị lỗi, nhập giờ vào/ra thực tế, lý do và chứng từ (ví dụ biên bản giao ca), rồi bấm Lưu và gửi duyệt.",
    "Quản đốc duyệt giải trình; Admin chấm công xử lý lại công. Sau đó bấm Tải lại.",
  ] },
  OVERTIME_ERROR: { title: "Giờ OT đã duyệt nhưng thiếu lượt quẹt", owner: "TT", target: "corrections", button: "Mở Giải trình", steps: [
    "Người có OT được duyệt nhưng máy chấm công thiếu lượt vào hoặc ra cho giờ OT.",
    "Mở tab Giải trình, lập giải trình cho đúng giờ OT thực tế và gửi duyệt.",
    "Quản đốc duyệt; Admin chấm công xử lý lại công. Sau đó bấm Tải lại.",
  ] },
  UNRESOLVED_CORRECTION: { title: "Giải trình chưa duyệt xong", owner: "TT_QD", target: "corrections", button: "Mở Giải trình", steps: [
    "Mở tab Giải trình và tìm giải trình của các người dưới đây.",
    "DRAFT:Giải trình đang Nháp hoặc Bị trả lại: Tổ trưởng sửa rồi gửi duyệt, hoặc hủy nếu không cần nữa.",
    "PENDING:Giải trình đang Chờ duyệt: Quản đốc mở và bấm Duyệt (hoặc trả lại nếu sai).",
  ] },
  UNRESOLVED_OVERTIME: { title: "Đề nghị OT chưa duyệt xong", owner: "TT_QD", steps: [
    "Vào menu Tăng ca (OT), mở các đề nghị của những người dưới đây.",
    "DRAFT:Đề nghị đang Nháp hoặc Bị trả lại: Tổ trưởng gửi duyệt, hoặc hủy nếu không làm OT.",
    "PENDING:Đề nghị đang Chờ duyệt: Quản đốc bấm Duyệt đề nghị hoặc từ chối, trước giờ bắt đầu OT.",
    "Đề nghị đã qua giờ bắt đầu mà chưa duyệt thì không duyệt được nữa: hủy đề nghị.",
  ] },
  UNRESOLVED_LEAVE: { title: "Đơn nghỉ chưa duyệt xong", owner: "TT_QD", steps: [
    "Vào menu Nghỉ & quỹ phép, mở đơn của các người dưới đây.",
    "DRAFT:Đơn đang Nháp hoặc Bị trả lại: người lập gửi duyệt hoặc hủy.",
    "PENDING:Đơn đang Chờ duyệt: người duyệt duyệt hoặc từ chối.",
  ] },
  UNROUTED_PUNCH: { title: "Lượt quẹt chưa ghép được vào ca", owner: "AD", target: "raw", button: "Mở Lượt quẹt gốc", steps: [
    "Thường do người quẹt thẻ vào ngày không có lịch ca, hoặc quẹt lệch quá xa giờ ca.",
    "Admin mở Lượt quẹt gốc để xem. Nếu người đó thật sự đi làm, Tổ trưởng bổ sung lịch ca (Ca & phân ca) hoặc lập giải trình.",
    "Admin bấm Xử lý lượt quẹt chờ ở tab Bảng công, rồi bấm Tải lại.",
  ] },
  UNPROCESSED_DAY: { title: "Ngày công chưa được tính", owner: "AD", target: "daily", button: "Mở Bảng công", steps: [
    "Admin chấm công nhập file máy chấm công còn thiếu (tab Nhập tệp).",
    "Admin bấm Xử lý lượt quẹt chờ ở tab Bảng công, rồi bấm Tải lại.",
  ] },
  STALE_ATTENDANCE: { title: "Công cần tính lại vì dữ liệu vừa thay đổi", owner: "AD", target: "daily", button: "Mở Bảng công", steps: ["Admin bấm Xử lý lượt quẹt chờ ở tab Bảng công, rồi bấm Tải lại."] },
  STALE_OVERTIME: { title: "OT cần tính lại vì dữ liệu vừa thay đổi", owner: "AD", target: "daily", button: "Mở Bảng công", steps: ["Admin bấm Xử lý lượt quẹt chờ ở tab Bảng công, rồi bấm Tải lại."] },
  ORPHAN_ATTENDANCE: { title: "Có công nhưng lịch ca đã bị bỏ", owner: "AD", target: "daily", button: "Mở Bảng công", steps: ["Admin bấm Xử lý lượt quẹt chờ để tính lại theo lịch ca hiện hành, rồi bấm Tải lại."] },
  INVALID_WORK_UNITS: { title: "Số công trong ngày không hợp lệ", owner: "AD", target: "daily", button: "Mở Bảng công", steps: ["Admin xử lý lại công. Nếu vẫn còn, báo bộ phận kỹ thuật kèm tên người và ngày."] },
  EMPLOYMENT_INVALID: { title: "Có công ngoài thời gian làm việc của nhân viên", owner: "TT", target: "daily", button: "Mở Bảng công", steps: ["Đối chiếu ngày vào làm / nghỉ việc với bộ phận Nhân sự.", "Nếu lịch ca sai, sửa lịch ca; nếu hồ sơ sai, Nhân sự cập nhật. Sau đó Admin xử lý lại công."] },
  SOURCE_COVERAGE_MISSING: { title: "Admin chưa xác nhận đã nhận đủ dữ liệu chấm công", owner: "AD", steps: [
    "Sau khi nhập đủ file máy chấm công của kỳ, Admin mở tab này và điền mục Admin xác nhận đủ nguồn (cuối trang).",
    "Nếu sau đó nhập thêm file, Admin phải xác nhận lại.",
  ] },
  COLLECTION_WINDOW_OPEN: { title: "Chưa hết thời gian nhận dữ liệu chấm công", owner: "NONE", steps: ["Chờ tới {until} rồi bấm Tải lại. Không cần làm gì thêm."] },
  PERIOD_NOT_OPEN: { title: "Kỳ công không còn mở", owner: "NONE", steps: ["Kỳ đã chốt hoặc khóa nên không xác nhận được nữa."] },
  PERIOD_FROZEN: { title: "Kỳ công đã chốt hoặc khóa", owner: "NONE", steps: ["Kỳ đã chốt hoặc khóa nên không xác nhận được nữa."] },
};
const FALLBACK: Guide = { title: "Vấn đề cần kiểm tra", owner: "AD", steps: ["Liên hệ Admin chấm công, gửi kèm tên người và ngày bên dưới."] };
const ORDER = Object.keys(GUIDES);
const OWNER_LABELS: Record<Owner, string> = { TT: "Tổ trưởng", QD: "Quản đốc", AD: "Admin chấm công", TT_QD: "Tổ trưởng / Quản đốc", NONE: "Chờ" };
/** Việc gắn với ngày chưa diễn ra (hoặc đang diễn ra) chỉ cần chờ, không có gì để xử lý. */
const DATED_WAIT = new Set(["UNPROCESSED_DAY", "OVERTIME_ERROR", "STALE_ATTENDANCE", "STALE_OVERTIME"]);
const UNRESOLVED = new Set(["UNRESOLVED_CORRECTION", "UNRESOLVED_OVERTIME", "UNRESOLVED_LEAVE"]);

/** Trạng thái các hồ sơ (giải trình / đề nghị OT / đơn nghỉ) đang chặn, để biết việc đang ở Tổ trưởng hay người duyệt. */
function sourceStatuses(code: string, records: TeamConfirmationIssue[], review: TeamConfirmationReview) {
  const ids = new Set(records.flatMap(record => record.sourceId ? [record.sourceId] : []));
  const requests = (review.snapshot.requests as { id: string; status: string }[] | undefined) ?? [];
  const rows: { id: string; status: string }[] = code === "UNRESOLVED_CORRECTION" ? review.corrections : code === "UNRESOLVED_LEAVE" ? review.leaves : code === "UNRESOLVED_OVERTIME" ? requests : [];
  const statuses = new Set(rows.filter(row => ids.has(row.id)).map(row => row.status));
  return { draft: statuses.has("DRAFT") || statuses.has("RETURNED"), pending: statuses.has("PENDING") };
}

/** Người làm và các bước áp dụng cho một nhóm việc; với hồ sơ chưa duyệt xong thì theo trạng thái hiện tại. */
function resolveGuide(code: string, records: TeamConfirmationIssue[], review: TeamConfirmationReview): Guide {
  const guide = GUIDES[code] ?? FALLBACK;
  if (!UNRESOLVED.has(code)) return guide;
  const { draft, pending } = sourceStatuses(code, records, review);
  const known = draft || pending;
  const owner: Owner = !known || (draft && pending) ? "TT_QD" : draft ? "TT" : "QD";
  const steps = guide.steps.flatMap(step => step.startsWith("DRAFT:") ? (!known || draft ? [step.slice(6)] : []) : step.startsWith("PENDING:") ? (!known || pending ? [step.slice(8)] : []) : [step]);
  return { ...guide, owner, steps };
}

export const vnToday = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
export const shortDate = (value: string) => `${value.slice(8, 10)}/${value.slice(5, 7)}`;
const vnDateTime = (value: string) => new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }).format(new Date(value));

function isMine(owner: Owner, user: AuthUser) {
  return (owner === "TT" && user.roles.includes("TT")) || (owner === "QD" && user.roles.includes("QD")) || (owner === "AD" && user.roles.includes("AD"))
    || (owner === "TT_QD" && (user.roles.includes("TT") || user.roles.includes("QD")));
}

/** Người (và ngày) bị ảnh hưởng của một nhóm việc, gồm cả người lấy từ giải trình / đơn nghỉ / đề nghị OT liên quan. */
function affected(code: string, records: TeamConfirmationIssue[], review: TeamConfirmationReview): string[] {
  const people = new Map(review.snapshot.roster.map(person => [person.id, `${person.code} · ${person.fullName}`]));
  const sources = new Set(records.flatMap(record => record.sourceId ? [record.sourceId] : []));
  const pairs: { id: string; date?: string }[] = records.flatMap(record => record.employeeId ? [{ id: record.employeeId, date: record.workDate }] : []);
  if (code === "UNRESOLVED_CORRECTION") for (const correction of review.corrections) if (sources.has(correction.id)) for (const item of correction.items ?? []) pairs.push({ id: item.employeeId, date: item.workDate.slice(0, 10) });
  if (code === "UNRESOLVED_LEAVE") for (const leave of review.leaves) if (sources.has(leave.id)) pairs.push({ id: leave.employeeId });
  if (code === "UNRESOLVED_OVERTIME") for (const row of review.overtime) if (row.requestIds.some(id => sources.has(id))) pairs.push({ id: row.employeeId, date: row.workDate });
  const byPerson = new Map<string, Set<string>>();
  for (const pair of pairs) { const dates = byPerson.get(pair.id) ?? new Set(); if (pair.date) dates.add(pair.date); byPerson.set(pair.id, dates); }
  return [...byPerson].map(([id, dates]) => {
    const list = [...dates].sort();
    const shown = list.slice(0, 6).map(shortDate).join(", ") + (list.length > 6 ? ` và ${list.length - 6} ngày khác` : "");
    return (people.get(id) ?? "Nhân sự ngoài phạm vi xem") + (shown ? ` · ${shown}` : "");
  }).sort();
}

/** Tách việc chặn thành các nhóm cần xử lý (theo mã) và phần chỉ cần chờ (ngày chưa diễn ra). */
function splitBlockers(review: TeamConfirmationReview) {
  const today = vnToday();
  const waiting = review.blockers.filter(issue => issue.code === "COLLECTION_WINDOW_OPEN" || (DATED_WAIT.has(issue.code) && issue.workDate && issue.workDate >= today));
  const groups = new Map<string, TeamConfirmationIssue[]>();
  for (const issue of review.blockers) if (!waiting.includes(issue)) groups.set(issue.code, [...(groups.get(issue.code) ?? []), issue]);
  return { waiting, groups };
}

/** Số việc còn phải làm (không tính phần chỉ cần chờ). */
export function pendingStepCount(review: TeamConfirmationReview): number {
  const { groups } = splitBlockers(review);
  return [...groups].filter(([code, records]) => resolveGuide(code, records, review).owner !== "NONE").length;
}

function PeopleList({ lines }: { lines: string[] }) {
  if (!lines.length) return null;
  const head = lines.slice(0, 3);
  return <div className="confirm-step-people">
    <Text type="secondary">Ai bị ảnh hưởng:</Text>
    <ul>{head.map(line => <li key={line}>{line}</li>)}</ul>
    {lines.length > 3 && <details><summary>Xem thêm {lines.length - 3} người</summary><ul>{lines.slice(3).map(line => <li key={line}>{line}</li>)}</ul></details>}
  </div>;
}

/** Danh sách việc phải xong trước khi xác nhận, mỗi việc có người làm, các bước và người bị ảnh hưởng. */
export function ConfirmationSteps({ review, user, onNavigate, canViewRaw }: { review: TeamConfirmationReview; user: AuthUser; onNavigate?: (target: GuideTarget) => void; canViewRaw: boolean }) {
  const { waiting, groups } = splitBlockers(review);
  const ownerRank = (owner: Owner) => (isMine(owner, user) ? 0 : owner === "NONE" ? 2 : 1);
  const steps = [...groups].map(([code, records]) => ({ code, records, guide: resolveGuide(code, records, review) }))
    .sort((a, b) => ownerRank(a.guide.owner) - ownerRank(b.guide.owner) || (ORDER.indexOf(a.code) + 1 || 99) - (ORDER.indexOf(b.code) + 1 || 99));
  const waitingDates = [...new Set(waiting.flatMap(issue => issue.workDate ? [issue.workDate] : []))].sort();
  const collecting = waiting.some(issue => issue.code === "COLLECTION_WINDOW_OPEN");
  return <div className="confirm-steps">
    {steps.map(({ code, records, guide }, index) => {
      const mine = isMine(guide.owner, user);
      const people = affected(code, records, review);
      return <section key={code} className={`confirm-step${mine ? " confirm-step-mine" : ""}`}>
        <div className="confirm-step-head">
          <span className="confirm-step-number" aria-hidden="true">{index + 1}</span>
          <div>
            <Text strong>{guide.title}</Text>
            <div className="confirm-step-meta">
              <Tag color={mine ? "blue" : guide.owner === "NONE" ? "default" : "orange"}>{mine ? "Việc của bạn" : guide.owner === "NONE" ? "Chỉ cần chờ" : `Việc của ${OWNER_LABELS[guide.owner]}`}</Tag>
              {people.length > 0 && <Text type="secondary">{people.length} người</Text>}
            </div>
          </div>
        </div>
        <ol className="confirm-step-how">{guide.steps.map(step => <li key={step}>{step.replace("{until}", vnDateTime(review.collection.until))}</li>)}</ol>
        <PeopleList lines={people} />
        {guide.target && onNavigate && (guide.target !== "raw" || canViewRaw) && <Button size="small" onClick={() => onNavigate(guide.target!)}>{guide.button}</Button>}
      </section>;
    })}
    {waiting.length > 0 && <section className="confirm-step confirm-step-wait">
      <Text strong>Chỉ cần chờ, không phải làm gì</Text>
      {waitingDates.length > 0 && <div>{waitingDates.length} ngày làm việc từ {shortDate(waitingDates[0])} đến {shortDate(waitingDates.at(-1)!)} chưa diễn ra hoặc chưa kết thúc nên chưa có công.</div>}
      {collecting && <div>Hệ thống còn nhận dữ liệu chấm công đến {vnDateTime(review.collection.until)}; sau thời điểm đó bấm Tải lại.</div>}
    </section>}
  </div>;
}

/** Cảnh báo rút gọn: chỉ liệt kê những gì đáng xem, gom phần lặp lại hằng ngày thành một dòng. */
export function WarningDigest({ review }: { review: TeamConfirmationReview }) {
  const people = new Map(review.snapshot.roster.map(person => [person.id, `${person.code} · ${person.fullName}`]));
  const { single, buckets } = partitionIssues(review.warnings);
  const routine = buckets.find(bucket => bucket.routine);
  const repeated = buckets.filter(bucket => !bucket.routine);
  const describe = (issue: TeamConfirmationIssue) => {
    const flags = (issue.flags ?? []).map(flag => FLAG_LABELS[flag] ?? "Ngoại lệ");
    if (isLargeUnapproved(issue)) return `Ở lại ngoài giờ ${formatMinutes(issue.minutes!)} phút không có OT duyệt: kiểm tra có phải làm thêm thật`;
    if (issue.flags?.includes("LATE") && issue.lateMinutes) flags[issue.flags.indexOf("LATE")] += ` ${issue.lateMinutes} phút`;
    if (issue.flags?.includes("EARLY") && issue.earlyMinutes) flags[issue.flags.indexOf("EARLY")] += ` ${issue.earlyMinutes} phút`;
    return flags.join(", ") || "Cần xem lại";
  };
  const routineDays = routine ? new Set(routine.records.map(record => record.employeeId + "|" + record.workDate)).size : 0;
  const routineMinutes = routine ? routine.records.reduce((sum, record) => sum + (record.minutes ?? 0), 0) : 0;
  if (!review.warnings.length) return <Text type="secondary">Không có gì bất thường.</Text>;
  return <ul className="warning-digest">
    {single.map((issue, index) => <li key={index}><strong>{issue.employeeId ? people.get(issue.employeeId) ?? "Nhân sự ngoài phạm vi xem" : "Cả tổ"}</strong>{issue.workDate ? ` · ${shortDate(issue.workDate)}` : ""} · {describe(issue)}</li>)}
    {repeated.map(bucket => {
      const label = bucket.flags.map(flag => FLAG_LABELS[flag] ?? "Ngoại lệ").join(", ") || "Ngoại lệ";
      const names = [...new Set(bucket.records.map(record => people.get(record.employeeId ?? "") ?? "Nhân sự ngoài phạm vi xem"))].sort();
      return <li key={bucket.key}><strong>{label}</strong>: {bucket.records.length} lần · {names.length} người
        <details><summary>Xem chi tiết</summary><ul>{bucket.records.map((record, index) => <li key={index}>{people.get(record.employeeId ?? "") ?? "Nhân sự ngoài phạm vi xem"}{record.workDate ? ` · ${shortDate(record.workDate)}` : ""} · {describe(record)}</li>)}</ul></details>
      </li>;
    })}
    {routine && <li className="warning-digest-routine"><Text type="secondary">Quẹt vào sớm hoặc ra muộn vài phút (dưới {LARGE_UNAPPROVED_MINUTES} phút): {routineDays} ngày, tổng {formatMinutes(routineMinutes / 60)} giờ. Phần này không tính OT, không cần xử lý.</Text></li>}
  </ul>;
}
