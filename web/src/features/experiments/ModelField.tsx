import type { Model } from "../../domain/models/schema";
import { m } from "../../paraglide/messages";
import { Form } from "../../ui/kit/Form";
import { Select } from "../../ui/kit/Select";
import { modelName } from "../../ui/model-names";

export type ModelOption = Pick<Model, "id" | "name"> & {
  currentVersionId: string | null;
};

export function ModelField({
  disabled,
  models,
  value,
  onChange,
}: {
  disabled: boolean;
  models: readonly ModelOption[];
  value: string;
  onChange: (modelId: string) => void;
}) {
  return (
    <Form.Field label={m.observation_model_label()} required>
      <Select
        disabled={disabled}
        options={models.map((model) => ({
          label: [
            modelName(model),
            !model.currentVersionId && m.exp_no_version(),
          ]
            .filter(Boolean)
            .join(" · "),
          value: model.id,
        }))}
        value={value}
        onChange={onChange}
      />
    </Form.Field>
  );
}
