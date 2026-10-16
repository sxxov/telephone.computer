import type { GroupItem } from "../groups/requests";
import {
  chatsToRegister,
  isSelected,
  type Selection,
  type SelectionChange,
} from "../groups/selection";

/** The Space a chat is in, as far as it is known. */
export type ChatSpace =
  | { readonly kind: "loading" | "none" }
  | {
      readonly kind: "in";
      readonly groupId: string;
      readonly name: string;
      readonly selection: r<Selection>;
    };

/** The Spaces' chat selections as the reads left them: each one, and whether any is still read. */
export type SpaceReads = {
  readonly selections: readonly (r<Selection> | null)[];
  readonly pending: boolean;
};

/**
 * The first active Space whose chats hold this chat. Until the Spaces and
 * every selection are read the answer is `loading`, so a chat in a Space is
 * never shown as in none; a selection that could not be read (null) names no
 * Space rather than a wrong one.
 */
export function chatSpaceOf(
  chatKey: string,
  spaces: readonly r<GroupItem>[],
  reads: r<SpaceReads>,
  spacesPending: boolean,
): ChatSpace {
  if (spacesPending || reads.pending) return { kind: "loading" };
  const index = reads.selections.findIndex(
    (selection: r<Selection> | null) =>
      selection !== null && isSelected(selection, chatKey),
  );
  const space = spaces[index];
  const selection = reads.selections[index];
  if (space === undefined || selection === undefined || selection === null)
    return { kind: "none" };
  return {
    kind: "in",
    groupId: space.groupId,
    name: space.name,
    selection,
  };
}

/**
 * Removing a chat from its Space is an unassign. The server learns the chats
 * the change names first: just this chat for a chosen list, every loaded chat
 * when Select All is on, since leaving it keeps the others shared as a list
 * (C55).
 */
export function removeRequest<T extends { readonly chatKey: string }>(
  selection: r<Selection>,
  chatKey: string,
  loaded: readonly T[],
): { change: SelectionChange; chats: readonly T[] } {
  const change: SelectionChange = { kind: "unassign", chatKey };
  return { change, chats: chatsToRegister(selection, change, loaded) };
}
