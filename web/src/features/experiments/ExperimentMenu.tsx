import {
  Archive,
  ArchiveRestore,
  Download,
  Pencil,
  Pin,
  Trash2,
} from "lucide-react";
import { useState } from "react";

import type { Experiment } from "../../domain/experiments/schema";
import { identifierLabel } from "../../domain/identifiers/schema";
import {
  archiveExperiment,
  removeExperiment,
  setExperimentVersionPin,
  unarchiveExperiment,
} from "../../functions/experiments";
import { m } from "../../paraglide/messages";
import { PageMenu } from "../../ui/ActionsMenu";
import { useConfirmDestructive } from "../../ui/confirmDestructive";
import { FormDialog } from "../../ui/FormDialog";
import { useAsyncAction } from "../../ui/hooks/useAsyncAction";
import { useNavigateAfterWrite } from "../../ui/hooks/useNavigateAfterWrite";
import type { DropdownItem } from "../../ui/kit/DropdownMenu";
import { Form } from "../../ui/kit/Form";
import { Select } from "../../ui/kit/Select";
import { toast } from "../../ui/kit/Toast";
import { ExperimentDialog } from "./ExperimentDialog";
import type { ModelOption } from "./ModelField";

export function ExperimentMenu({
  experiment,
  modelFixed,
  hasRecords,
  models,
  versions,
  defaultVersionId,
}: {
  experiment: Experiment;
  modelFixed: boolean;
  hasRecords: boolean;
  models: ModelOption[];
  versions: { id: string }[];
  defaultVersionId: string | null;
}) {
  const confirmDestructive = useConfirmDestructive();
  const navigateAfterWrite = useNavigateAfterWrite();
  const [editing, setEditing] = useState(false);

  const action = useAsyncAction();
  const [setting, setSetting] = useState(false);
  const [pin, setPin] = useState<string | null>(experiment.pinnedVersionId);
  const items: DropdownItem[] = [
    {
      key: "export",
      icon: Download,
      label: m.experiment_export(),
      href: `/experiments/${experiment.id}/workbook`,
    },
    {
      key: "version",
      icon: Pin,
      label: m.exp_version_settings(),
      onClick: () => {
        setPin(experiment.pinnedVersionId);
        setSetting(true);
      },
    },
    {
      key: "archive",
      icon: experiment.archivedAt ? ArchiveRestore : Archive,
      label: experiment.archivedAt ? m.exp_reopen() : m.exp_archive(),
      disabled: action.busy,
      onClick: () =>
        void action.run(
          () =>
            (experiment.archivedAt ? unarchiveExperiment : archiveExperiment)({
              data: { experiment: experiment.id },
            }),
          m.experiment_not_saved(),
          {
            onSuccess: (updated) =>
              toast.success(
                updated.archivedAt === null
                  ? m.exp_reopened_toast()
                  : updated.pinnedVersionId
                    ? m.exp_archived_toast()
                    : m.exp_archived_plain_toast(),
              ),
          },
        ),
    },
    { type: "divider" },
    {
      key: "edit",
      icon: Pencil,
      label: m.experiment_menu_edit(),
      onClick: () => setEditing(true),
    },
  ];
  if (!hasRecords) {
    items.push({
      key: "delete",
      icon: Trash2,
      danger: true,
      label: m.experiment_menu_delete(),
      onClick: () =>
        confirmDestructive({
          title: m.item_delete_title({ name: experiment.name }),
          confirmLabel: m.experiment_delete(),
          failure: m.experiment_not_deleted(),
          onConfirm: async () => {
            await removeExperiment({ data: { experiment: experiment.id } });
          },
          onSuccess: async () => {
            toast.success(m.item_deleted({ name: experiment.name }));
            await navigateAfterWrite({ to: "/experiments" });
          },
          invalidate: false,
        }),
    });
  }

  return (
    <>
      <PageMenu
        label={m.item_actions({ name: experiment.name })}
        items={items}
      />
      <FormDialog
        open={setting}
        onClose={() => setSetting(false)}
        title={m.exp_version_settings()}
        okText={m.save_action()}
        formId="experiment-version"
        okDisabled={experiment.archivedAt !== null && pin === null}
        busy={action.busy}
      >
        <Form
          id="experiment-version"
          onSubmit={(e) => {
            e.preventDefault();
            void action.run(
              () =>
                setExperimentVersionPin({
                  data: { experiment: experiment.id, versionId: pin },
                }),
              m.experiment_not_saved(),
              { onSuccess: () => setSetting(false) },
            );
          }}
        >
          <Form.Field
            label={m.exp_lock()}
            desc={
              experiment.archivedAt ? m.exp_archived_version_note() : undefined
            }
          >
            <Select
              disabled={action.busy}
              value={pin ?? ""}
              onChange={(v) => setPin(v || null)}
              options={[
                {
                  value: "",
                  disabled: experiment.archivedAt !== null,
                  label:
                    experiment.archivedAt && experiment.pinnedVersionId === null
                      ? m.exp_no_version()
                      : defaultVersionId
                        ? m.exp_follow_version({
                            version: identifierLabel(defaultVersionId),
                          })
                        : m.exp_follow(),
                },
                ...(experiment.pinnedVersionId &&
                !versions.some((v) => v.id === experiment.pinnedVersionId)
                  ? [
                      {
                        value: experiment.pinnedVersionId,
                        disabled: true,
                        label: m.exp_pinned_version({
                          version: identifierLabel(experiment.pinnedVersionId),
                        }),
                      },
                    ]
                  : []),
                ...versions.map((v) => ({
                  value: v.id,
                  label: m.exp_pinned_version({
                    version: identifierLabel(v.id),
                  }),
                })),
              ]}
            />
          </Form.Field>
        </Form>
      </FormDialog>
      <ExperimentDialog
        modelFixed={modelFixed}
        models={models}
        experiment={experiment}
        open={editing}
        onClose={() => setEditing(false)}
      />
    </>
  );
}
