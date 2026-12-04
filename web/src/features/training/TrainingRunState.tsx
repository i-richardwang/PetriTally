import type {
  TrainingAttempt,
  TrainingRun,
} from "../../domain/training/schema";
import { Status, type StatusProps } from "../../ui/kit/Status";
import {
  trainingAttemptIcon,
  trainingAttemptLabel,
  trainingAttemptTone,
  trainingRunIcon,
  trainingRunLabel,
  trainingRunTone,
} from "./labels";

export function TrainingRunState({
  run,
  ...props
}: { run: TrainingRun } & Omit<
  StatusProps,
  "children" | "tone" | "icon" | "spin"
>) {
  const { state } = run;
  return (
    <Status
      {...props}
      tone={trainingRunTone(run)}
      icon={trainingRunIcon(run)}
      spin={state.status === "running"}
    >
      {trainingRunLabel(run)}
    </Status>
  );
}

export function TrainingAttemptState({
  outcome,
}: {
  outcome: TrainingAttempt["outcome"];
}) {
  return (
    <Status
      tone={trainingAttemptTone(outcome)}
      icon={trainingAttemptIcon(outcome)}
      spin={outcome === null}
    >
      {trainingAttemptLabel(outcome)}
    </Status>
  );
}
