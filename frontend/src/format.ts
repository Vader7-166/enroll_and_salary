// vi-VN dùng dấu phẩy thập phân: "170,017 phút" dễ bị đọc nhầm thành 170 nghìn phút, nên số phút chỉ hiện tối đa 1 chữ số lẻ.
const minuteNumber = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });

/** Số phút đã làm tròn 1 chữ số thập phân, không kèm đơn vị. */
export function formatMinutes(value: number | string): string {
  return minuteNumber.format(Number(value));
}

/** Làm tròn số phút về 1 chữ số thập phân để tách giờ/phút không ra "60p". */
export function roundMinutes(value: number): number {
  return Math.round(value * 10) / 10;
}
