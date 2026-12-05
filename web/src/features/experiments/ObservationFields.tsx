import type { CalendarDay } from "../../domain/experiments/schema";
import type { Model } from "../../domain/models/schema";
import { m } from "../../paraglide/messages";
import { Form } from "../../ui/kit/Form";
import { Input } from "../../ui/kit/Input";
import { CountedClassesField } from "../models/CountedClassesField";
import { DayField } from "./DayField";

export interface ObservationValue {
  observedOn: CalendarDay;

  countedClasses: string[];
  note: string;
}

export function ObservationFields({
  value,
  onChange,
  inoculatedOn,
  taken,
  model,
  disabled,
}: {
  value: ObservationValue;
  onChange: (value: ObservationValue) => void;
  inoculatedOn: CalendarDay;
  taken: readonly CalendarDay[];
  model: Model;
  disabled: boolean;
}) {
  return (
    <>
      <DayField
        label={m.observation_date_label()}
        disabled={disabled}
        value={value.observedOn}
        earliest={{
          day: inoculatedOn,
          error: m.observation_before_inoculation(),
        }}
        taken={{ days: taken, error: m.observation_day_taken() }}
        onChange={(observedOn) => onChange({ ...value, observedOn })}
      />
      <CountedClassesField
        label={m.observation_counted_classes_label()}
        desc={m.observation_counted_classes_description()}
        disabled={disabled}
        model={model}
        value={value.countedClasses}
        onChange={(countedClasses) => onChange({ ...value, countedClasses })}
      />
      <Form.Field label={m.note_label()}>
        <Input
          disabled={disabled}
          value={value.note}
          onValueChange={(note) => onChange({ ...value, note })}
        />
      </Form.Field>
    </>
  );
}
