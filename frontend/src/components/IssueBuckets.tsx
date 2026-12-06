import type { ReactNode } from "react";
import { Tag, Typography } from "antd";
import { formatMinutes } from "../format";

const { Text } = Typography;

export const FLAG_LABELS: Record<string, string> = {
  MISSING_IN: "Thiếu lượt vào", MISSING_OUT: "Thiếu lượt ra", MISSING_PUNCH: "Thiếu lượt quẹt", LATE: "Đi muộn", EARLY: "Về sớm", ABSENT: "Vắng mặt", AMBIGUOUS: "Mơ hồ", UNAPPROVED_WORK: "Làm ngoài khoảng duyệt", APPROVED_NOT_WORKED: "Đã duyệt nhưng thiếu giờ thực tế", UNMATCHED_PUNCH: "Lượt quẹt chưa xác định", AWAITING_PUNCHES: "Chờ lượt quẹt", INVALID_PAIR: "Cặp quẹt không hợp lệ",
};

/** Làm ngoài khoảng OT đã duyệt quá ngưỡng này (phút/ngày) luôn được liệt kê riêng: có thể là làm thêm thật mà chưa lập
 * đề nghị OT. Chỉ là ngưỡng hiển thị, không đổi cách tính công hay OT. */
export const LARGE_UNAPPROVED_MINUTES = 30;
/** Một loại vấn đề lặp theo người/ngày từ chừng này trường hợp trở lên được gom thành một dòng tổng. */
const COLLAPSE_FROM = 4;

export interface BucketIssue { code: string; employeeId?: string; workDate?: string; flags?: string[]; minutes?: number }
export interface IssueBucket<T extends BucketIssue> { key: string; code: string; flags: string[]; routine: boolean; records: T[] }

/** Quẹt vào sớm / ra muộn vài phút ngoài ca: xảy ra gần như mỗi ngày, hệ thống đã tự loại khỏi OT. */
function isRoutine(item: BucketIssue): boolean {
  return item.code === "OVERTIME_EXCEPTION" && item.flags?.length === 1 && item.flags[0] === "UNAPPROVED_WORK";
}

export function isLargeUnapproved(item: BucketIssue): boolean {
  return isRoutine(item) && (item.minutes ?? 0) > LARGE_UNAPPROVED_MINUTES;
}

/**
 * Tách danh sách vấn đề thành các mục hiện riêng và các nhóm gom theo loại (mã + cờ), để vài ngoại lệ thật không bị
 * chìm giữa hàng trăm dòng giống nhau. Luôn gom "làm ngoài khoảng duyệt" mức nhỏ; luôn hiện riêng mức lớn và các vấn đề
 * không gắn với người cụ thể.
 */
export function partitionIssues<T extends BucketIssue>(items: T[]): { single: T[]; buckets: IssueBucket<T>[]; largeUnapproved: number } {
  const byKind = new Map<string, IssueBucket<T>>();
  for (const item of items) {
    if (!item.employeeId || isLargeUnapproved(item)) continue;
    const flags = [...(item.flags ?? [])].sort();
    const key = item.code + "|" + flags.join(",");
    const bucket = byKind.get(key);
    if (bucket) bucket.records.push(item);
    else byKind.set(key, { key, code: item.code, flags, routine: isRoutine(item), records: [item] });
  }
  const buckets = [...byKind.values()].filter(bucket => bucket.routine || bucket.records.length >= COLLAPSE_FROM);
  const collapsed = new Set<T>(buckets.flatMap(bucket => bucket.records));
  return { single: items.filter(item => !collapsed.has(item)), buckets, largeUnapproved: items.filter(isLargeUnapproved).length };
}

function duration(minutes: number): string {
  return minutes >= 60 ? `${formatMinutes(minutes / 60)} giờ` : `${formatMinutes(minutes)} phút`;
}

function shortDate(value: string): string {
  const [, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}`;
}

function dateList(dates: string[]): string {
  const shown = dates.slice(0, 8).map(shortDate).join(", ");
  return dates.length > 8 ? `${shown} và ${dates.length - 8} ngày khác` : shown;
}

/** Một dòng tổng cho một nhóm vấn đề, kèm phần "Xem theo người" thu gọn. */
export function IssueBucketSummary<T extends BucketIssue>({ bucket, title, color, person, largeUnapproved = 0, footer }: {
  bucket: IssueBucket<T>;
  title: string;
  color: "error" | "warning";
  person: (item: T) => string | undefined;
  largeUnapproved?: number;
  footer?: ReactNode;
}) {
  const people = new Map<string, { label: string; dates: Set<string>; count: number; minutes: number; max: number }>();
  for (const record of bucket.records) {
    const id = record.employeeId ?? "";
    let row = people.get(id);
    if (!row) people.set(id, (row = { label: person(record) ?? "Nhân sự ngoài phạm vi xem", dates: new Set(), count: 0, minutes: 0, max: 0 }));
    row.count += 1;
    if (record.workDate) row.dates.add(record.workDate.slice(0, 10));
    row.minutes += record.minutes ?? 0;
    row.max = Math.max(row.max, record.minutes ?? 0);
  }
  const rows = [...people.values()].sort((a, b) => b.minutes - a.minutes || b.count - a.count || a.label.localeCompare(b.label));
  const allDates = [...new Set(bucket.records.flatMap(record => record.workDate ? [record.workDate.slice(0, 10)] : []))].sort();
  const cases = rows.reduce((total, row) => total + (row.dates.size || row.count), 0);
  const total = rows.reduce((sum, row) => sum + row.minutes, 0);
  const range = allDates.length ? ` · ngày ${shortDate(allDates[0])}${allDates.length > 1 ? ` → ${shortDate(allDates.at(-1)!)}` : ""}` : "";
  return <li className="issue-bucket">
    <Tag color={color}>{title}</Tag>
    {!bucket.routine && bucket.flags.map(flag => <Tag key={flag}>{FLAG_LABELS[flag] ?? "Ngoại lệ cần rà soát"}</Tag>)}
    {bucket.routine ? <>
      <div><Text strong>Lệch lớn (trên {LARGE_UNAPPROVED_MINUTES} phút/ngày): {largeUnapproved ? `${largeUnapproved} ngày công, liệt kê riêng để rà soát` : "không có"}.</Text></div>
      <div>Lệch nhỏ (tối đa {LARGE_UNAPPROVED_MINUTES} phút/ngày): {cases} ngày công · {rows.length} người · tổng {duration(total)}{range}.</div>
      <div><Text type="secondary">Quẹt vào sớm hoặc ra muộn vài phút ngoài ca. Phần thời gian này không tính OT vì không có đề nghị OT duyệt trước; không cần xử lý từng ngày.</Text></div>
    </> : <div><Text strong>{cases} trường hợp · {rows.length} người{range}</Text></div>}
    {footer}
    <details className="issue-bucket-people">
      <summary>Xem theo người ({rows.length})</summary>
      <ul>{rows.map(row => <li key={row.label}>
        <strong>{row.label}</strong> · {row.dates.size || row.count} {row.dates.size ? "ngày" : "trường hợp"}
        {bucket.routine ? ` · tổng ${duration(row.minutes)} · nhiều nhất ${formatMinutes(row.max)} phút/ngày` : row.dates.size ? ` · ${dateList([...row.dates].sort())}` : ""}
      </li>)}</ul>
    </details>
  </li>;
}
