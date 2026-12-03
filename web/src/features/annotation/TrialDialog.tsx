import { useState } from "react";

import { DEFAULT_TRAINING_PRESET_ID } from "../../domain/training/recipes";
import { createTrainingRun } from "../../functions/training";
import { m } from "../../paraglide/messages";
import { FormDialog } from "../../ui/FormDialog";
import { useAsyncAction } from "../../ui/hooks/useAsyncAction";
import { useNavigateAfterWrite } from "../../ui/hooks/useNavigateAfterWrite";
import { Form } from "../../ui/kit/Form";
import { Select } from "../../ui/kit/Select";
import { Text } from "../../ui/kit/Text";
import { ToggleGroup } from "../../ui/kit/ToggleGroup";
import type { BatchDetail } from "./review-queue";

const FORM_ID = "batch-trial";

type Scope = "train" | "all";

/**
 * Starts a trial training run with a batch's changes laid over the reviewed
 * annotations of one dataset: the changes in its training subset only, or in
 * every subset. The reviewed annotations stay as they are; the run trains on
 * a frozen snapshot. Opens the run once it is queued.
 */
export function TrialDialog({
  open,
  onClose,
  detail,
}: {
  open: boolean;
  onClose: () => void;
  detail: BatchDetail;
}) {
  const action = useAsyncAction();
  const datasets = [
    ...new Map(
      detail.memberships.map((member) => [member.datasetId, member.name]),
    ),
  ];
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={m.batch_trial_title()}
      busy={action.busy}
      formId={FORM_ID}
      okText={m.batch_trial_start()}
      okDisabled={datasets.length === 0}
    >
      <TrialForm detail={detail} datasets={datasets} action={action} />
    </FormDialog>
  );
}

function TrialForm({
  detail,
  datasets,
  action,
}: {
  detail: BatchDetail;
  datasets: [string, string][];
  action: ReturnType<typeof useAsyncAction>;
}) {
  const navigateAfterWrite = useNavigateAfterWrite();
  const [dataset, setDataset] = useState(datasets[0]?.[0] ?? "");
  const [scope, setScope] = useState<Scope>("train");
  const submit = () =>
    void action.run(
      () =>
        createTrainingRun({
          data: {
            dataset,
            presetId: DEFAULT_TRAINING_PRESET_ID,
            overrides: {},
            targetWorkerId: null,
            overlay: {
              changesetId: detail.batch.id,
              split: scope === "train" ? "train" : undefined,
              opIds: detail.ops
                .filter(
                  (row) =>
                    (row.status === "pending" && !row.conflict) ||
                    row.status === "applied",
                )
                .map((row) => row.id),
            },
          },
        }),
      m.batch_trial_not_started(),
      {
        invalidate: false,
        onSuccess: (run) =>
          navigateAfterWrite({
            to: "/models/$model/runs/$runId",
            params: { model: run.modelId, runId: run.id },
          }),
      },
    );
  return (
    <Form
      id={FORM_ID}
      onSubmit={(event) => {
        event.preventDefault();
        if (dataset) submit();
      }}
    >
      <Text type="secondary">{m.batch_trial_description()}</Text>
      {datasets.length === 0 ? (
        <Text type="warning">{m.batch_trial_unavailable()}</Text>
      ) : (
        <>
          <Form.Field label={m.dataset_label()}>
            <Select
              aria-label={m.dataset_label()}
              value={dataset}
              onChange={setDataset}
              disabled={action.busy}
              options={datasets.map(([value, label]) => ({ value, label }))}
            />
          </Form.Field>
          <Form.Field label={m.batch_trial_scope()} fieldset>
            <ToggleGroup
              aria-label={m.batch_trial_scope()}
              variant="outlined"
              value={scope}
              options={[
                { value: "train", label: m.batch_trial_train() },
                { value: "all", label: m.batch_trial_all() },
              ]}
              onChange={setScope}
            />
          </Form.Field>
        </>
      )}
    </Form>
  );
}
