import type { CalendarDay } from "../../domain/experiments/schema";
import { DatePicker } from "../../ui/kit/DatePicker";
import { Form } from "../../ui/kit/Form";

export function DayField({
  label,
  disabled,
  value,
  onChange,
  earliest,
  taken,
}: {
  label: string;
  disabled: boolean;
  value: CalendarDay;
  onChange: (value: CalendarDay) => void;
  earliest?: { day: CalendarDay; error: string };
  taken?: { days: readonly CalendarDay[]; error: string };
}) {
  return (
    <Form.Field
      label={label}
      // CalendarDay is ISO YYYY-MM-DD, so string comparison matches date order.
      validate={() =>
        earliest && value < earliest.day
          ? earliest.error
          : taken?.days.includes(value)
            ? taken.error
            : null
      }
      required
    >
      <DatePicker
        disabled={disabled}
        earliest={earliest?.day}
        value={value}
        onChange={onChange}
      />
    </Form.Field>
  );
}
