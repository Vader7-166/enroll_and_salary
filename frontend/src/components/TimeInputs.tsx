import { DatePicker, TimePicker } from "antd";
import dayjs from "dayjs";

/**
 * Ô chọn giờ và ngày giờ luôn theo khung 24 giờ. Ô gốc của trình duyệt (type="time", type="datetime-local") hiển thị
 * 12 hay 24 giờ tùy ngôn ngữ của máy, nên cùng một màn hình có máy hiện "06:00 CH", có máy hiện "18:00".
 * Giá trị trao đổi vẫn là chuỗi như ô gốc: "HH:mm" và "YYYY-MM-DDTHH:mm", để form và API không phải đổi.
 */
const TIME = "HH:mm";
const DATE_TIME = "YYYY-MM-DDTHH:mm";

interface TextInputProps {
  value?: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  "aria-label"?: string;
  id?: string;
}

export function TimeInput({ value, onChange, disabled, placeholder = "Chọn giờ (24h)", id, ...rest }: TextInputProps) {
  return <TimePicker
    id={id}
    aria-label={rest["aria-label"]}
    format={TIME}
    needConfirm={false}
    showNow={false}
    disabled={disabled}
    placeholder={placeholder}
    style={{ width: "100%" }}
    value={value ? dayjs("2000-01-01T" + value) : null}
    onChange={time => onChange?.(time ? time.format(TIME) : "")}
  />;
}

export function DateTimeInput({ value, onChange, disabled, placeholder = "dd/mm/yyyy hh:mm", id, ...rest }: TextInputProps) {
  return <DatePicker
    id={id}
    aria-label={rest["aria-label"]}
    showTime={{ format: TIME }}
    format="DD/MM/YYYY HH:mm"
    needConfirm={false}
    disabled={disabled}
    placeholder={placeholder}
    style={{ width: "100%" }}
    value={value ? dayjs(value) : null}
    onChange={time => onChange?.(time ? time.format(DATE_TIME) : "")}
  />;
}
