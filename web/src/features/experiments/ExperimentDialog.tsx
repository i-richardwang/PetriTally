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
  modelFixed,
  models,
  open,
  onClose,
}: {
  experiment: Experiment;
  modelFixed: boolean;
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
        modelFixed={modelFixed}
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
  modelFixed,
  models,
  action,
  onDone,
}: {
  experiment: Experiment;
  modelFixed: boolean;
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
                ...(!modelFixed && { modelId }),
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
      <ModelField
        desc={modelFixed ? m.experiment_model_fixed() : undefined}
        models={models}
        value={modelId}
        onChange={setModelId}
        disabled={action.busy || modelFixed}
      />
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
