import { useState } from "react";

import type { AddSamples, ModelTag } from "../../domain/corpus/schema";
import { addModelSamplesAction } from "../../functions/corpus";
import { m } from "../../paraglide/messages";
import { FormDialog } from "../../ui/FormDialog";
import { useAsyncAction } from "../../ui/hooks/useAsyncAction";
import { Form } from "../../ui/kit/Form";
import { Input } from "../../ui/kit/Input";
import { Select } from "../../ui/kit/Select";
import { toast } from "../../ui/kit/Toast";
import { LoadInboxPicker } from "../photos/InboxPicker";
import { ImageDropZone } from "../upload/ImageDropZone";
import { usePhotosOnHand } from "../upload/usePhotosOnHand";

export function AddSamplesDialog({
  model,
  tags,
  images,
  experiments,
  open,
  onClose,
  heading,
}: {
  model: string;
  tags: ModelTag[];
  images?: AddSamples["images"];
  experiments?: { id: string; name: string }[];
  open: boolean;
  onClose: () => void;
  heading?: string;
}) {
  const [tag, setTag] = useState("");
  const [name, setName] = useState("");
  const [experiment, setExperiment] = useState(experiments?.[0]?.id ?? "");
  const photos = usePhotosOnHand();
  const action = useAsyncAction();
  const source =
    images ??
    (experiments
      ? { experiment }
      : photos.photos.flatMap((p) =>
          p.state.status === "stored"
            ? [{ digest: p.state.digest, filename: p.filename }]
            : [],
        ));
  const ready =
    (Array.isArray(source) ? source.length > 0 : !!source.experiment) &&
    !photos.storing &&
    !photos.failed &&
    (tag !== "new" || !!name.trim());
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={heading ?? m.corpus_add_menu()}
      busy={action.busy}
      formId="add-samples"
      okText={m.add_action()}
      okDisabled={!ready}
    >
      <Form
        id="add-samples"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(
            () =>
              addModelSamplesAction({
                data: {
                  model,
                  images: source,
                  tags: tag && tag !== "new" ? [tag] : [],
                  newTag: tag === "new" ? name : undefined,
                },
              }),
            m.corpus_add_nothing_added(),
            {
              onSuccess: (result) => {
                onClose();
                toast.success(
                  result.added > 0
                    ? m.corpus_added_toast({ added: result.added })
                    : m.corpus_already_present_toast(),
                );
              },
            },
          );
        }}
      >
        {open && !images && !experiments && (
          <LoadInboxPicker onHand={photos} disabled={action.busy} />
        )}
        {!images && !experiments && (
          <ImageDropZone
            photos={photos.photos}
            onUpload={photos.upload}
            onRemove={photos.remove}
            disabled={action.busy}
          />
        )}
        {experiments && (
          <Form.Field label={m.experiment_column_experiment()}>
            <Select
              value={experiment}
              onChange={setExperiment}
              options={experiments.map((e) => ({ value: e.id, label: e.name }))}
            />
          </Form.Field>
        )}
        <Form.Field label={m.corpus_tags()}>
          <Select
            value={tag}
            onChange={setTag}
            options={[
              { value: "", label: m.corpus_no_tag() },
              ...tags.map((t) => ({ value: t.id, label: t.name })),
              { value: "new", label: m.corpus_new_tag() },
            ]}
          />
        </Form.Field>
        {tag === "new" && (
          <Form.Field label={m.corpus_new_tag()}>
            <Input maxLength={80} value={name} onValueChange={setName} />
          </Form.Field>
        )}
      </Form>
    </FormDialog>
  );
}
