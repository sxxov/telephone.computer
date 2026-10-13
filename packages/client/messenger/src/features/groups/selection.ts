/** How a paid group's chats are chosen: every chat, or the listed ones. */
type SelectionMode = "all" | "explicit";

/** One page of a paid group's selection, as the API returned it. */
export type SelectionPage =
  | {
      kind: "selection";
      mode: SelectionMode;
      accessEpoch: number;
      keys: readonly string[];
      next: string | null;
    }
  | { kind: "not_authorized" | "conflict" };

/** A paid group's chat selection as far as it has been read. */
export type Selection = {
  mode: SelectionMode;
  accessEpoch: number;
  /** The listed chat keys read so far; Select All needs none. */
  keys: ReadonlySet<string>;
  /** Every page was read at one access epoch. */
  complete: boolean;
};

export type SelectionRead =
  | { kind: "loading" }
  | { kind: "ready"; selection: Selection }
  | { kind: "not_authorized" }
  /** The selection changed while it was paged; it is read again. */
  | { kind: "changed" };

/** One change to a paid group's selection (P1-04 routes). */
export type SelectionChange =
  | { kind: "mode"; mode: SelectionMode; expectedAccessEpoch: number }
  | { kind: "assign" | "unassign"; chatKey: string };

/** Combines the pages read so far into one selection. */
export function readSelection(
  pages: readonly r<SelectionPage>[] | undefined,
): SelectionRead {
  const first = pages?.[0];
  if (pages === undefined || first === undefined) return { kind: "loading" };
  if (first.kind !== "selection") {
    return first.kind === "not_authorized"
      ? { kind: "not_authorized" }
      : { kind: "changed" };
  }
  const keys = new Set<string>();
  for (const page of pages) {
    if (page.kind !== "selection" || page.accessEpoch !== first.accessEpoch)
      return { kind: "changed" };
    for (const key of page.keys) keys.add(key);
  }
  const last = pages.at(-1);
  return {
    kind: "ready",
    selection: {
      mode: first.mode,
      accessEpoch: first.accessEpoch,
      keys,
      complete: last?.kind === "selection" && last.next === null,
    },
  };
}

/**
 * Whether a chat is in the group. Select All includes every chat, those on
 * the phone now and those found later (C44); otherwise only listed chats.
 */
export function isSelected(selection: r<Selection>, chatKey: string): boolean {
  return selection.mode === "all" || selection.keys.has(chatKey);
}

/**
 * Tapping a chat adds or removes it. Removing one while Select All is on asks
 * the server to keep the other current chats as a list (C55).
 */
export function toggleChat(
  selection: r<Selection>,
  chatKey: string,
): SelectionChange {
  return isSelected(selection, chatKey)
    ? { kind: "unassign", chatKey }
    : { kind: "assign", chatKey };
}

/**
 * The loaded chats the server must know before a change. Adding or removing
 * one listed chat needs only that chat. Select All shares every chat, and
 * leaving it keeps the chats shared until then (C55), so those changes
 * register every chat loaded on this phone.
 */
export function chatsToRegister<T extends { readonly chatKey: string }>(
  selection: r<Selection>,
  change: r<SelectionChange>,
  loaded: readonly T[],
): readonly T[] {
  if (change.kind === "mode" || selection.mode === "all") return loaded;
  return loaded.filter((chat: T) => chat.chatKey === change.chatKey);
}

/** Select All, so chats found later join too; null when it is already on. */
export function selectAll(selection: r<Selection>): SelectionChange | null {
  return selection.mode === "all"
    ? null
    : { kind: "mode", mode: "all", expectedAccessEpoch: selection.accessEpoch };
}

/** Keeps today's chats and stops new ones joining; null when already so. */
export function stopFutureChats(
  selection: r<Selection>,
): SelectionChange | null {
  return selection.mode === "explicit"
    ? null
    : {
        kind: "mode",
        mode: "explicit",
        expectedAccessEpoch: selection.accessEpoch,
      };
}

/** What a selection means, in the words the group screen shows. */
export function selectionSummary(selection: r<Selection>): string {
  return selection.mode === "all"
    ? "Select All: every chat on this phone is shared, including chats found later. Removing one chat switches to the chats chosen now, and new chats stop joining."
    : "Only the chosen chats are shared. New chats do not join.";
}
