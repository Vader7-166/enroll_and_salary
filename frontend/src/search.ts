import type { SelectProps } from "antd";

/** Bỏ dấu tiếng Việt và viết thường, để gõ "hai duong" vẫn khớp "Hải Dương". */
export function searchText(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase();
}

/** Mọi từ gõ vào đều phải có trong nhãn, không cần đúng thứ tự: "bn to 1" khớp "NM-BN-D1-T1 · Tổ 1". */
export function matchesSearch(input: string, label: unknown): boolean {
  const text = searchText(label);
  return searchText(input).split(/\s+/).filter(Boolean).every(word => text.includes(word));
}

/** Props cho dropdown chọn công ty / cơ sở / phân xưởng / tổ: cho gõ để tìm, không phân biệt dấu. */
export const unitSearchProps = {
  showSearch: true,
  filterOption: (input: string, option?: { label?: unknown }) => matchesSearch(input, option?.label),
} satisfies Pick<SelectProps, "showSearch" | "filterOption">;
