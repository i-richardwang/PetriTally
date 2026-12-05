import { useState } from "react";

import type { Experiment } from "../../domain/experiments/schema";
import { updateExperiment } from "../../functions/experiments";
import { m } from "../../paraglide/messages";
import { FormDialog } from "../../ui/FormDialog";
import {
  type AsyncAction,
  useAsyncAction,
} from "../../ui/hooks/useAsyncAction";
import { Form } from "../../ui/kit/Form";
import { ExperimentFields, readExperimentFields } from "./ExperimentFields";
import { ModelField, type ModelOption } from "./ModelField";

const FORM_ID = "edit-experiment";

export function ExperimentDialog({
  experiment,
  models,
  open,
  onClose,
}: {
  experiment: Experiment;
  models: ModelOption[];
  open: boolean;
  onClose: () => void;
}) {
  const action = useAsyncAction();
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={m.experiment_edit_heading()}
      okText={m.save_action()}
      formId={FORM_ID}
      busy={action.busy}
    >
      <EditExperimentForm
        experiment={experiment}
        models={models}
        action={action}
        onDone={onClose}
      />
    </FormDialog>
  );
}

function EditExperimentForm({
  experiment,
  models,
  action,
  onDone,
}: {
  experiment: Experiment;
  models: ModelOption[];
  action: AsyncAction;
  onDone: () => void;
}) {
  const [modelId, setModelId] = useState(experiment.modelId);
  const [inoculatedOn, setInoculatedOn] = useState(experiment.inoculatedOn);
  const [countsUnclear, setCountsUnclear] = useState(experiment.countsUnclear);
  return (
    <Form
      id={FORM_ID}
      onSubmit={(event) => {
        event.preventDefault();
        const fields = readExperimentFields(new FormData(event.currentTarget));
        void action.run(
          () =>
            updateExperiment({
              data: {
                experiment: experiment.id,
                ...fields,
                ...(models.length > 0 && { modelId }),
                inoculatedOn,
                countsUnclear,
              },
            }),
          m.experiment_not_saved(),
          {
            onSuccess: onDone,
          },
        );
      }}
    >
      {models.length > 0 && (
        <ModelField
          models={models}
          value={modelId}
          onChange={setModelId}
          disabled={action.busy}
        />
      )}
      <ExperimentFields
        disabled={action.busy}
        defaults={experiment}
        inoculatedOn={inoculatedOn}
        onInoculatedOnChange={setInoculatedOn}
        countsUnclear={countsUnclear}
        onCountsUnclearChange={setCountsUnclear}
      />
    </Form>
  );
}
