import type { RememberProgress, RememberStarted } from "../memories/remember";

/**
 * What the app knows of one message's Remember this since the chat opened:
 * the ask in flight, why it failed, the request it opened, and an Undo.
 */
export type RememberEntry =
  | { step: "starting" }
  | { step: "failed"; text: string }
  | { step: "tracking"; requestId: string }
  /** The message already had a valid memory of the person's own (P3-20): no request, the memory is known. */
  | { step: "saved"; memoryId: string; undoFailed: boolean }
  /** `requestId` is null when the memory being taken back was already there, so no request made it. */
  | { step: "undoing"; requestId: string | null }
  | { step: "undo_failed"; requestId: string };

export type RememberLedger = ReadonlyMap<string, RememberEntry>;

export type LedgerAction =
  | { kind: "set"; messageId: string; entry: RememberEntry }
  | { kind: "clear"; messageId: string };

export const EMPTY_LEDGER: RememberLedger = new Map();

/**
 * The ledger after a change; a message not asked about has no entry. The
 * message changed last is the last entry, which is the one the notice tells.
 */
export function ledgerState(
  ledger: RememberLedger,
  action: r<LedgerAction>,
): RememberLedger {
  const next = new Map(ledger);
  next.delete(action.messageId);
  if (action.kind === "set") next.set(action.messageId, { ...action.entry });
  return next;
}

/** The message whose request changed last, which the notice after the menu tells about; null when none was asked. */
export function latestAsked(ledger: RememberLedger): string | null {
  let latest: string | null = null;
  for (const messageId of ledger.keys()) latest = messageId;
  return latest;
}

/** The request an entry follows; null while there is none (asking, or the ask failed). */
export function requestOf(entry: r<RememberEntry> | undefined): string | null {
  if (
    entry === undefined ||
    entry.step === "starting" ||
    entry.step === "failed" ||
    entry.step === "saved"
  )
    return null;
  return entry.requestId;
}

/** The entry for how the server answered the ask: its request, or why there is none. */
export function startedEntry(started: r<RememberStarted>): RememberEntry {
  switch (started.kind) {
    case "requested":
    case "existing":
      return { step: "tracking", requestId: started.requestId };
    case "already_remembered":
      return { step: "saved", memoryId: started.memoryId, undoFailed: false };
    case "not_found":
      return {
        step: "failed",
        text: "This chat is still syncing. Try again",
      };
    case "too_many_open":
      return {
        step: "failed",
        text: "Too many saves are waiting. Try again soon",
      };
    case "unavailable":
    case "unsupported":
      return { step: "failed", text: "Couldn't save. Try again" };
  }
}

/**
 * What the Remember this row shows. It is a pending state until the request
 * finishes; Undo is offered only once there is a memory to take back, and
 * returns the row to `idle`.
 */
export type RememberRow =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; memoryId: string; undoFailed: boolean }
  | { kind: "undoing" }
  | { kind: "nothing" }
  | { kind: "failed"; text: string };

const COULD_NOT_SAVE = "Couldn't save. Try again";

function trackedRow(
  progress: r<RememberProgress> | null | undefined,
  undoFailed: boolean,
): RememberRow {
  if (progress === null || progress === undefined) return { kind: "saving" };
  if (progress.kind !== "status")
    return { kind: "failed", text: COULD_NOT_SAVE };
  switch (progress.state) {
    case "pending":
      return { kind: "saving" };
    case "done":
      return { kind: "saved", memoryId: progress.memoryId, undoFailed };
    case "nothing_to_remember":
      return { kind: "nothing" };
    case "failed":
      return { kind: "failed", text: COULD_NOT_SAVE };
  }
}

/** The row for a message from its entry and the progress of its request. */
export function rememberRow(
  entry: r<RememberEntry> | undefined,
  progress: r<RememberProgress> | null | undefined,
): RememberRow {
  if (entry === undefined) return { kind: "idle" };
  switch (entry.step) {
    case "starting":
      return { kind: "saving" };
    case "failed":
      return { kind: "failed", text: entry.text };
    case "tracking":
      return trackedRow(progress, false);
    case "saved":
      return {
        kind: "saved",
        memoryId: entry.memoryId,
        undoFailed: entry.undoFailed,
      };
    case "undoing":
      return { kind: "undoing" };
    case "undo_failed":
      return trackedRow(progress, true);
  }
}

/** Where a memory is saved, as the confirmation says it: the Space's name, or the user's own. */
function savedWhere(space: string | null): string {
  return space === null ? "your memories" : `${space} memories`;
}

/** The row's words: "Saved to Family memories", or "Saved to your memories" for a chat in no Space. */
export function rememberText(
  row: r<RememberRow>,
  space: string | null,
): string {
  switch (row.kind) {
    case "idle":
      return "Remember this";
    case "saving":
      return `Saving to ${savedWhere(space)}…`;
    case "saved":
      return row.undoFailed
        ? "Couldn't undo. Try again"
        : `Saved to ${savedWhere(space)}`;
    case "undoing":
      return "Undoing…";
    case "nothing":
      return "Nothing to remember in this message";
    case "failed":
      return row.text;
  }
}
