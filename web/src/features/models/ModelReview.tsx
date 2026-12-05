import { Link } from "@tanstack/react-router";
import { CheckCheck, ListChecks, Play } from "lucide-react";

import { acceptClearSuggestions } from "../../functions/changesets";
import { m } from "../../paraglide/messages";
import { useConfirmDestructive } from "../../ui/confirmDestructive";
import { useRouteRefresh } from "../../ui/hooks/useRouteRefresh";
import { Button } from "../../ui/kit/Button";
import { Empty } from "../../ui/kit/Empty";
import { Flexbox } from "../../ui/kit/Flex";
import { Status } from "../../ui/kit/Status";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../ui/kit/Table";
import { Tag } from "../../ui/kit/Tag";
import { TextLink } from "../../ui/kit/TextLink";
import { toast } from "../../ui/kit/Toast";
import { PageSection } from "../../ui/Page";
import { ReviewTask } from "../annotation/ReviewTask";
import { ReviewTaskList } from "../annotation/ReviewTaskList";
import type { ModelReviewData } from "../annotation/review-queue";
import {
  sampleStateLabel,
  sampleStateTone,
  splitLabel,
} from "../corpus/labels";

export function ModelReview({
  model,
  tasks,
  images,
  task,
}: Pick<ModelReviewData, "model" | "tasks" | "images" | "task">) {
  const confirm = useConfirmDestructive();
  const first = images[0];
  useRouteRefresh(10_000);
  const empty = (
    <Empty
      icon={ListChecks}
      title={m.batch_empty()}
      description={m.ai_empty_description()}
    />
  );
  const acceptClear = () =>
    confirm({
      title: m.ai_accept_clear(),
      content: images.some((image) => image.validation)
        ? m.ai_validation_warning()
        : m.ai_accept_clear_description(),
      confirmLabel: m.ai_accept_clear(),
      failure: m.ai_decision_failed(),
      onConfirm: async () => {
        const outcome = await acceptClearSuggestions({
          data: { modelId: model.id },
        });
        toast.success(m.ai_bulk_result(outcome));
      },
    });
  return (
    <>
      <PageSection
        title={m.ai_pending_images_title({ count: images.length })}
        extra={
          first ? (
            <>
              <Button icon={CheckCheck} onClick={acceptClear}>
                {m.ai_accept_clear()}
              </Button>
              <Button
                type="primary"
                icon={Play}
                render={
                  <Link
                    to="/models/$model/images/$digest"
                    params={{ model: model.id, digest: first.digest }}
                    search={{ queue: "pending" }}
                  />
                }
              >
                {m.ai_start_review()}
              </Button>
            </>
          ) : undefined
        }
      >
        <Table
          aria-label={m.ai_pending_images_tab()}
          narrow="cards"
          empty={first ? undefined : empty}
        >
          <TableHeader>
            <tr>
              <TableHead>{m.image_label()}</TableHead>
              <TableHead>{m.status_label()}</TableHead>
              <TableHead>{m.ai_suggestions_label()}</TableHead>
            </tr>
          </TableHeader>
          <TableBody>
            {images.map((image) => (
              <TableRow key={image.digest} clickable>
                <TableCell cellSlot="title">
                  <TextLink
                    render={
                      <Link
                        to="/models/$model/images/$digest"
                        params={{ model: model.id, digest: image.digest }}
                        search={{ queue: "pending" }}
                      />
                    }
                  >
                    {image.filename}
                  </TextLink>
                </TableCell>
                <TableCell cellLabel={m.status_label()}>
                  <Flexbox horizontal align="center" gap={6} wrap="wrap">
                    <Status tone={sampleStateTone(image.state)}>
                      {sampleStateLabel(image.state)}
                    </Status>
                    {image.validation ? (
                      <Tag size="small" color="warning">
                        {splitLabel("val")}
                      </Tag>
                    ) : null}
                  </Flexbox>
                </TableCell>
                <TableCell cellLabel={m.ai_suggestions_label()}>
                  {image.pendingAiCount === 0
                    ? m.batch_progress_scan()
                    : image.needsCheck > 0
                      ? m.batch_progress_open({
                          checks: image.needsCheck,
                          certain: image.pendingAiCount - image.needsCheck,
                        })
                      : m.ai_pending_summary_clear({
                          count: image.pendingAiCount,
                        })}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </PageSection>
      <PageSection title={m.ai_tasks_tab()}>
        <ReviewTaskList
          modelId={model.id}
          tasks={tasks}
          empty={<Empty icon={ListChecks} title={m.ai_tasks_empty()} />}
          selectedTask={task?.summary.id}
          detail={task && <ReviewTask modelId={model.id} {...task} />}
        />
      </PageSection>
    </>
  );
}
