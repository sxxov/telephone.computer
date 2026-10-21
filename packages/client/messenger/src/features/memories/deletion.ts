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

/** A confirmation as the kit's `dialogs.confirm` asks it. */
type Question = {
  title: string;
  message: string;
  confirmLabel: string;
  tone: "destructive";
};

/** The question asked before a memory is deleted: the system's confirmation, Delete in red, and Cancel. */
const DELETE_QUESTION: Question = {
  title: "Delete this memory?",
  message: "It will no longer be used for suggestions.",
  confirmLabel: "Delete",
  tone: "destructive",
};

/**
 * Asks before a memory is deleted (`dialogs.confirm`), and deletes it only
 * when the person chooses Delete: Cancel, a tap outside and Back delete
 * nothing.
 */
export async function askToDelete(
  confirm: (question: r<Question>) => Promise<boolean>,
  remove: () => void,
): Promise<void> {
  if (await confirm(DELETE_QUESTION)) remove();
}
