import type { DeleteOutcome } from "./actions";

/** Where deleting one memory stands, as the Sources sheet shows it. */
export type DeleteStep = "idle" | "deleting" | "deleted" | "failed";

/** The parts of a delete mutation the step reads. */
export type DeleteState = {
  readonly status: "idle" | "pending" | "success" | "error";
  readonly data: DeleteOutcome | undefined;
};

/**
 * The step a delete is at. A memory the server no longer has is as good as
 * deleted; only an answer that it could not say leaves the sheet as it was,
 * with a way to try again.
 */
export function deleteStep(state: r<DeleteState>): DeleteStep {
  switch (state.status) {
    case "idle":
      return "idle";
    case "pending":
      return "deleting";
    case "error":
      return "failed";
    case "success":
      return state.data === "unavailable" ? "failed" : "deleted";
  }
}

/**
 * The confirmation before a memory is deleted, for a ConfirmDialog: Delete,
 * the loss it asks about, and Cancel. Nothing is deleted unless Delete is
 * chosen.
 */
export function deleteDialog(
  state: r<{ visible: boolean; onDelete: () => void; onCancel: () => void }>,
) {
  return {
    visible: state.visible,
    title: "Delete this memory?",
    message: "It will no longer be used for suggestions.",
    actions: [
      {
        label: "Delete",
        tone: "destructive" as const,
        onPress: state.onDelete,
      },
    ],
    onCancel: state.onCancel,
  };
}
