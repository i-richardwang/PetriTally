import type { SampleState } from "../../domain/corpus/read-model";
import type { ImageSplit } from "../../domain/training/schema";
import { m } from "../../paraglide/messages";
import type { StatusTone } from "../../ui/kit/Status";

const SPLIT_LABELS = {
  train: m.image_split_train,
  val: m.image_split_val,
} as const satisfies Record<ImageSplit, () => string>;

export function splitLabel(split: ImageSplit): string {
  return SPLIT_LABELS[split]();
}

const STATE_LABELS = {
  reviewed: m.reviewed_label,
  draft: m.annotation_draft_label,
  detected: m.to_review_label,
  unread: m.not_counted_label,
} as const satisfies Record<SampleState, () => string>;

export function sampleStateLabel(state: SampleState): string {
  return STATE_LABELS[state]();
}

const SAMPLE_STATE_TONE = {
  reviewed: "success",
  draft: "warning",
  detected: "warning",
  unread: "neutral",
} as const satisfies Record<SampleState, StatusTone>;

export function sampleStateTone(state: SampleState): StatusTone {
  return SAMPLE_STATE_TONE[state];
}
