import type { InspectionTarget } from "../../domain/annotation/changesets";
import type { AnnotationRef } from "../../domain/annotation/schema";
import { readImageOverview, readImageRegion } from "../images/public";
import { readTask } from "./access";
import { inspectRegion } from "./inspection";
import { renderContext, renderInspection, renderTask } from "./rendering";
import { savePreview } from "./tasks";

export async function inspectAnnotationRegion(
  ref: AnnotationRef,
  target: InspectionTarget,
) {
  return renderInspection(await inspectRegion(ref, target));
}

export async function readAnnotationContext(taskId: string) {
  const { run } = await readTask(taskId);
  return renderContext(
    run.id,
    run.definition,
    await readImageOverview(
      run.definition.image,
      run.definition.config,
      run.definition.scope,
      run.definition.coverage,
    ),
  );
}
export async function viewAnnotationTask(taskId: string) {
  const { run, task } = await readTask(taskId);
  return renderTask(
    run.id,
    run.definition,
    task.region,
    await readImageRegion(
      run.definition.image,
      run.definition.config,
      task.region.id,
      run.definition.scope,
      run.definition.coverage,
    ),
  );
}
export async function previewAnnotationTask(taskId: string, proposal: unknown) {
  const { run, task, content, proposalId } = await savePreview(
    taskId,
    proposal,
  );
  return {
    proposalId,
    panels: await renderTask(
      run.id,
      run.definition,
      task.region,
      await readImageRegion(
        run.definition.image,
        run.definition.config,
        task.region.id,
        run.definition.scope,
        run.definition.coverage,
      ),
      { content, proposalId },
    ),
  };
}
