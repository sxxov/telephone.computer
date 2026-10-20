import { selectionSummary, type SelectionRead } from "../../selection";
import { couldNotRead, reading } from "../../../../lib/copy";

/** The caption under Shared chats: what the selection means, or why it is not known. */
export function chatsCaption(read: r<SelectionRead>, failed: boolean): string {
  if (failed) return couldNotRead("this Space's chats");
  switch (read.kind) {
    case "loading":
    case "changed":
      return reading("this Space's chats");
    case "not_authorized":
      return "You no longer have access to this Space.";
    case "ready":
      return read.selection.complete
        ? selectionSummary(read.selection)
        : `${selectionSummary(read.selection)} Reading more of the Space's chats…`;
  }
}

/** What the section says when no chat fits. */
export function emptyText(isReading: boolean, query: string): string {
  if (isReading) return reading("chats");
  return query.trim() === ""
    ? "No chats on this phone yet."
    : "No chats match your search.";
}
