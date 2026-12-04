import { canonicalJson } from "../../lib/json/canonical";
import type { AnnotationInstance, ReviewSource } from "./schema";

export type DraftOrigin = ReviewSource | "pending";

interface DraftState {
  instances: AnnotationInstance[];
  origin: DraftOrigin | null;
}

export interface AnnotationDraft extends DraftState {
  base: AnnotationInstance[] | null;
  past: DraftState[];
  future: DraftState[];
  saving: boolean;
}

export type DraftAction =
  | { type: "replace"; instances: AnnotationInstance[] }
  | { type: "restart"; instances: AnnotationInstance[]; origin: DraftOrigin }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "submit" }
  | { type: "failed" };

export function openDraft(
  base: AnnotationInstance[] | null,
  start: DraftState,
): AnnotationDraft {
  return { ...start, base, past: [], future: [], saving: false };
}

function snapshot({ instances, origin }: DraftState): DraftState {
  return { instances, origin };
}

function commit(state: AnnotationDraft, next: DraftState): AnnotationDraft {
  if (canonicalJson(next) === canonicalJson(snapshot(state))) return state;
  return {
    ...state,
    ...next,
    past: [...state.past, snapshot(state)],
    future: [],
  };
}

// Ignore all actions except "failed" while saving so queued gestures cannot mutate the draft.
export function reduceDraft(
  state: AnnotationDraft,
  action: DraftAction,
): AnnotationDraft {
  if (action.type === "failed") return { ...state, saving: false };
  if (state.saving) return state;
  switch (action.type) {
    case "submit":
      return { ...state, saving: true };
    case "replace":
      return commit(state, {
        instances: action.instances,
        origin: state.origin,
      });
    case "restart":
      return commit(state, {
        instances: action.instances,
        origin: action.origin,
      });
    case "undo": {
      const previous = state.past.at(-1);
      return previous
        ? {
            ...state,
            ...previous,
            past: state.past.slice(0, -1),
            future: [...state.future, snapshot(state)],
          }
        : state;
    }
    case "redo": {
      const next = state.future.at(-1);
      return next
        ? {
            ...state,
            ...next,
            past: [...state.past, snapshot(state)],
            future: state.future.slice(0, -1),
          }
        : state;
    }
  }
}
