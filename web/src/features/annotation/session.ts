import { useBlocker, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useReducer } from "react";

import {
  type AnnotationDraft,
  type DraftAction,
  type DraftOrigin,
  openDraft,
  reduceDraft,
} from "../../domain/annotation/draft";
import type { Review } from "../../domain/annotation/readings";
import type { AnnotationInstance } from "../../domain/annotation/schema";
import { businessFailureSchema } from "../../domain/errors";
import type { Model } from "../../domain/models/schema";
import { confirmScan } from "../../functions/changesets";
import { updateAnnotation } from "../../functions/review";
import { canonicalJson } from "../../lib/json/canonical";
import { m } from "../../paraglide/messages";
import { useConfirmDestructive } from "../../ui/confirmDestructive";
import { useAsyncAction } from "../../ui/hooks/useAsyncAction";
import { classForShortcut } from "./class-keys";
import { isOwnedKey } from "./keys";

interface Opening {
  key: string;
  origin: DraftOrigin | null;
  revisionId: string | null;
  scan: { changesetId: string; scanOpIds: string[] } | null;
  base: AnnotationInstance[] | null;
  instances: AnnotationInstance[];
}

interface SessionState {
  opening: Opening;
  draft: AnnotationDraft;
  panning: boolean;
  selectedId: string | null;
  activeClass: string;
  conflicted: boolean;
}

type SessionAction =
  | { type: "open"; opening: Opening; activeClass: string }
  | { type: "conflict" }
  | { type: "panning"; panning: boolean }
  | { type: "selectedId"; selectedId: string | null }
  | { type: "activeClass"; activeClass: string }
  | DraftAction;

function opened(opening: Opening, activeClass: string): SessionState {
  return {
    opening,
    draft: openDraft(opening.base, {
      instances: opening.instances,
      origin: opening.origin,
    }),
    panning: false,
    selectedId: null,
    activeClass,
    conflicted: false,
  };
}

function reduceSession(
  state: SessionState,
  action: SessionAction,
): SessionState {
  switch (action.type) {
    case "open":
      return opened(action.opening, action.activeClass);
    case "restart":
      return {
        ...state,
        selectedId: null,
        draft: reduceDraft(state.draft, action),
      };
    case "conflict":
      return {
        ...state,
        conflicted: true,
        draft: reduceDraft(state.draft, { type: "failed" }),
      };
    case "panning":
      return { ...state, panning: action.panning };
    case "selectedId":
      return { ...state, selectedId: action.selectedId };
    case "activeClass":
      return { ...state, activeClass: action.activeClass };
    default:
      return { ...state, draft: reduceDraft(state.draft, action) };
  }
}

export type Standing =
  "edited" | "reviewed" | "draft" | "pending" | "detection" | "unread";

type SaveOutcome =
  | Awaited<ReturnType<typeof updateAnnotation>>
  | { status: "conflict" | "failed" };

interface ImageSession {
  instances: AnnotationInstance[];
  origin: DraftOrigin | null;
  loadDetection: (boxes: AnnotationInstance[]) => void;
  standing: Standing;
  saving: boolean;
  confirm: (complete?: true) => Promise<SaveOutcome>;
  discard: () => void;
  panning: boolean;
  selectedId: string | null;
  setSelectedId: (selectedId: string | null) => void;
  replaceInstances: (instances: AnnotationInstance[]) => void;
  history: { canUndo: boolean; canRedo: boolean };
  undo: () => void;
  redo: () => void;
  deleteSelected: () => void;
  boxClass: string;
  changeClass: (name: string) => void;
  activeClass: string;
  conflict: { reload: () => void } | null;
}

function openingOf(review: Review): Opening {
  const base = review.annotation?.instances ?? null;
  const { pendingScan } = review;
  const scanRows = pendingScan?.initial
    ? review.pendingAi.filter(
        (row) => row.changesetId === pendingScan.changesetId,
      )
    : [];
  const scan = pendingScan?.initial
    ? {
        changesetId: pendingScan.changesetId,
        scanOpIds: scanRows.map(({ id }) => id),
      }
    : null;
  const instances = scan
    ? scanRows.flatMap(({ delta }) => delta.after)
    : (base ?? []);
  const opening = {
    origin: scan ? ("pending" as const) : base ? ("review" as const) : null,
    base,
    instances,
    revisionId: review.revisionId,
    scan,
  };
  return { key: canonicalJson(opening), ...opening };
}

export function useImageSession({
  review,
  model,
  locked,
  reviewing,
}: {
  review: Review;
  model: Model;
  locked: boolean;
  reviewing: boolean;
}): ImageSession {
  const confirmDestructive = useConfirmDestructive();
  const opening = useMemo(() => openingOf(review), [review]);
  const [session, dispatch] = useReducer(reduceSession, null, () =>
    opened(opening, model.classes[0]!),
  );
  const { draft } = session;
  const dirty = draft.past.length > 0;
  if (opening.key !== session.opening.key && !draft.saving) {
    if (!dirty) {
      dispatch({
        type: "open",
        opening,
        activeClass: session.activeClass,
      });
    }
  }

  const router = useRouter();
  const instances = draft.instances;
  const saving = draft.saving;
  const shouldBlockLeave = useCallback(() => saving || dirty, [saving, dirty]);
  const blocker = useBlocker({
    shouldBlockFn: shouldBlockLeave,
    enableBeforeUnload: shouldBlockLeave,
    withResolver: true,
  });

  // Cancel blocked navigation without prompting while a save is in flight.
  useEffect(() => {
    if (blocker.status !== "blocked") return;
    if (saving) {
      blocker.reset();
      return;
    }
    return confirmDestructive({
      title: m.annotation_discard_confirm(),
      content: m.annotation_discard_description(),
      confirmLabel: m.annotation_discard(),
      failure: m.annotation_not_discarded(),
      onConfirm: blocker.proceed,
      onCancel: blocker.reset,
      invalidate: false,
    });
  }, [blocker, saving, confirmDestructive]);

  const selected =
    instances.find((instance) => instance.id === session.selectedId) ?? null;

  const replaceInstances = useCallback(
    (next: AnnotationInstance[]) =>
      dispatch({ type: "replace", instances: next }),
    [],
  );
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const redo = useCallback(() => dispatch({ type: "redo" }), []);
  const setPanning = useCallback(
    (panning: boolean) => dispatch({ type: "panning", panning }),
    [],
  );
  const setSelectedId = useCallback(
    (selectedId: string | null) => dispatch({ type: "selectedId", selectedId }),
    [],
  );

  const deleteSelected = useCallback(() => {
    if (!session.selectedId) return;
    replaceInstances(
      instances.filter((instance) => instance.id !== session.selectedId),
    );
    dispatch({ type: "selectedId", selectedId: null });
  }, [instances, session.selectedId, replaceInstances]);

  const changeClass = useCallback(
    (name: string) => {
      dispatch({ type: "activeClass", activeClass: name });
      if (!selected || selected.class === name) return;
      replaceInstances(
        instances.map((instance) =>
          instance.id === selected.id ? { ...instance, class: name } : instance,
        ),
      );
    },
    [instances, replaceInstances, selected],
  );

  const clearSelection = useCallback(
    () => dispatch({ type: "selectedId", selectedId: null }),
    [],
  );

  const { run: runSave } = useAsyncAction();
  const confirm = useCallback(
    async (complete?: true): Promise<SaveOutcome> => {
      if (draft.saving) return { status: "failed" };
      dispatch({ type: "submit" });
      const result = await runSave(
        () => {
          const data = {
            ref: review.ref,
            base: draft.base,
            instances: draft.instances,
            revisionId: session.opening.revisionId,
          };
          const scan = draft.origin === "pending" ? session.opening.scan : null;
          return (
            complete && scan
              ? confirmScan({ data: { ...data, ...scan } })
              : updateAnnotation({
                  data: {
                    ...data,
                    ...(complete && { complete }),
                    ...(scan && {
                      settleScanId: scan.changesetId,
                    }),
                  },
                })
          ).catch((error: unknown) => {
            const failure = businessFailureSchema.safeParse(error);
            if (failure.success && failure.data.code === "annotation_conflict")
              return { status: "conflict" } as const;
            throw error;
          });
        },
        m.annotation_not_saved(),
        {
          invalidate: false,
          onSuccess: async (value) => {
            if (value.status === "conflict") {
              dispatch({ type: "conflict" });
              return;
            }
            // Keep the old opening.key so stale props do not reset the saved draft before router.invalidate() finishes.
            dispatch({
              type: "open",
              opening: {
                ...opening,
                revisionId: value.revisionId,
                origin: "review",
                scan: null,
                base: draft.instances,
                instances: draft.instances,
              },
              activeClass: session.activeClass,
            });
            await router.invalidate();
          },
        },
      );
      if (!result.ok) {
        dispatch({ type: "failed" });
        return { status: "failed" };
      }
      return result.value;
    },
    [
      draft,
      review.ref,
      router,
      runSave,
      opening,
      session.opening,
      session.activeClass,
    ],
  );

  const discard = useCallback(
    () => dispatch({ type: "open", opening, activeClass: session.activeClass }),
    [opening, session.activeClass],
  );

  const { run: runReload } = useAsyncAction();
  const reload = useCallback(() => {
    discard();
    void runReload(() => router.invalidate(), m.annotation_not_reloaded(), {
      invalidate: false,
    });
  }, [discard, runReload, router]);

  useShortcuts({
    enabled: !saving && !locked,
    reviewing: reviewing && selected === null,
    onPanChange: setPanning,
    onEscape: clearSelection,
    onDelete: deleteSelected,
    onUndo: undo,
    onRedo: redo,
    classes: model.classes,
    onClassChange: changeClass,
  });

  const origin = draft.origin;
  return {
    instances,
    origin,
    loadDetection: (boxes) =>
      dispatch({ type: "restart", origin: "detection", instances: boxes }),
    standing: dirty
      ? "edited"
      : origin === "review"
        ? review.complete
          ? "reviewed"
          : "draft"
        : (origin ?? (review.detection ? "detection" : "unread")),
    saving,
    confirm,
    discard,
    panning: session.panning,
    selectedId: selected?.id ?? null,
    setSelectedId,
    replaceInstances,
    history: {
      canUndo: draft.past.length > 0,
      canRedo: draft.future.length > 0,
    },
    undo,
    redo,
    deleteSelected,
    boxClass: selected?.class ?? session.activeClass,
    changeClass,
    activeClass: session.activeClass,
    conflict: session.conflicted ? { reload } : null,
  };
}

function useShortcuts({
  enabled,
  reviewing,
  onPanChange,
  onEscape,
  onDelete,
  onUndo,
  onRedo,
  classes,
  onClassChange,
}: {
  enabled: boolean;
  reviewing: boolean;
  onPanChange: (panning: boolean) => void;
  onEscape: () => void;
  onDelete: () => void;
  onUndo: () => void;
  onRedo: () => void;
  classes: readonly string[];
  onClassChange: (name: string) => void;
}) {
  useEffect(() => {
    if (!enabled) {
      onPanChange(false);
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (isOwnedKey(event.target) || event.altKey) return;
      if (event.metaKey || event.ctrlKey) {
        if (event.key.toLowerCase() === "z") {
          event.preventDefault();
          (event.shiftKey ? onRedo : onUndo)();
        }
        return;
      }
      if (event.key === " ") {
        if (
          event.target instanceof HTMLElement &&
          event.target.closest(
            "button, a[href], input, select, textarea, [role]",
          )
        )
          return;
        event.preventDefault();
        onPanChange(true);
        return;
      }
      if (reviewing) return;
      if (event.key === "Escape") {
        onEscape();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        onDelete();
        return;
      }
      const shortcutClass = classForShortcut(classes, event.key);
      if (shortcutClass) onClassChange(shortcutClass);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === " ") onPanChange(false);
    };
    const release = () => onPanChange(false);
    const onVisibility = () => {
      if (document.hidden) onPanChange(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [
    enabled,
    reviewing,
    onPanChange,
    onEscape,
    onDelete,
    onUndo,
    onRedo,
    classes,
    onClassChange,
  ]);
}
