import { useFocusEffect } from "expo-router";
import { useCallback, useEffect } from "react";
import { TRY_AGAIN } from "../../lib/copy";
import { snackbar } from "../../ui/overlays/snackbar";
import { rememberText, type RememberRow } from "./remember-row";

/** The button a notice offers, and what it does; none while the request is in flight. */
function noticeAction(
  row: r<RememberRow>,
  run: r<{
    onRemember: () => void;
    onUndo: (memoryId: string) => void;
  }>,
): { label: string; onPress: () => void } | undefined {
  if (row.kind === "saved" && !row.undoFailed)
    return { label: "Undo", onPress: () => run.onUndo(row.memoryId) };
  if (row.kind === "saved")
    return { label: TRY_AGAIN, onPress: () => run.onUndo(row.memoryId) };
  if (row.kind === "failed")
    return { label: TRY_AGAIN, onPress: run.onRemember };
  return undefined;
}

/** Whether the snackbar tells this state: it shows an outcome, never the wait. */
function isOutcome(row: r<RememberRow>): boolean {
  return (
    row.kind === "saved" || row.kind === "failed" || row.kind === "nothing"
  );
}

/**
 * Tells what Remember this came to on the app's snackbar (DC-14), once there
 * is an outcome: "Saved to Family memories" (or "Saved to your memories") with
 * Undo, which takes the memory back; a request that gave no memory says so; a
 * failure says why and can be asked again.
 */
export function useRememberSnackbar(
  input: r<{
    row: RememberRow;
    /** The Space the chat is in; null for a chat in none, which saves to the user's own memories. */
    space: string | null;
    onRemember: () => void;
    onUndo: (memoryId: string) => void;
  }>,
): void {
  const { row } = input;
  const message = rememberText(row, input.space);
  useEffect(() => {
    if (!isOutcome(row)) return;
    const action = noticeAction(row, input);
    snackbar.notify(message, action === undefined ? {} : { action });
  }, [row.kind, message]);
}

/**
 * While the conversation is the screen on top its snackbars rest above the
 * composer, which reaches `bottom` up from the window's edge, not over it. A
 * screen opened over the conversation leaves the conversation mounted under
 * it, composer and all, and its snackbars rest on that screen's own bottom
 * edge, so the lift is the focused conversation's alone (AD5-5).
 */
export function useSnackbarAboveComposer(bottom: number): void {
  useFocusEffect(useCallback(() => snackbar.liftAbove(bottom), [bottom]));
}
