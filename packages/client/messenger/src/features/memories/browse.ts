import { formatDay, reading } from "../../lib";
import type { BrowserList } from "./api";
import { invalidationText, type MemoryRow, type PagedList } from "./history";
import type { SharedAssignment } from "./requests";

/** A row's place in the list's one group. */
type Segment = { index: number; count: number };

/** What a browser list shows in its rows' place: reading, failed with Try again, or why it is empty. */
export type ListPlace =
  | { state: "loading"; title: string }
  | { state: "failed"; title: string }
  | { state: "empty"; title: string };

/** What each browser list says while it has no rows. */
type PlaceWords = { failed: string; reading: string; empty: string };

/** The list's state in place of its rows, from its read. */
export function listPlace<T>(
  list: r<BrowserList<T>>,
  words: r<PlaceWords>,
): ListPlace {
  if (list.failed) return { state: "failed", title: words.failed };
  switch (list.list.kind) {
    case "loading":
      return { state: "loading", title: words.reading };
    case "changed":
      return { state: "loading", title: "Access changed. Reading again…" };
    case "unavailable":
      return { state: "empty", title: list.list.text };
    case "ready":
      return { state: "empty", title: words.empty };
  }
}

/** What the memories list says while it has no rows. */
export const MEMORY_WORDS: PlaceWords = {
  failed: "Memories could not be read.",
  reading: reading("memories"),
  empty: "No memories from this chat yet.",
};

/** What the shared chats list says while it has no rows. */
export const ASSIGNMENT_WORDS: PlaceWords = {
  failed: "Shared chats could not be read.",
  reading: reading("shared chats"),
  empty: "No member shares a chat with this group yet.",
};

/** The rows of a list that are read so far. */
export function rowsOf<T>(list: r<PagedList<T>>): readonly r<T>[] {
  if (list.kind !== "ready") return [];
  // `r<>` of a type parameter is opaque to TypeScript: each row of `r<PagedList<T>>` is an `r<T>`.
  return list.rows as readonly r<T>[];
}

/** One shared chat as its row says it. */
export type AssignmentItem = {
  key: string;
  assignment: SharedAssignment;
  title: string;
  subtitle: string;
  segment: Segment;
};

/**
 * The chats members share with a paid group (C17), as one group of rows. A
 * member's chats are never named to others: each row is a chat, or all of a
 * member's chats, with the day it was shared on the phone's calendar.
 */
export function assignmentItems(
  rows: readonly r<SharedAssignment>[],
  names: ReadonlyMap<string, string | null>,
  ownId: string,
  now: number,
): readonly AssignmentItem[] {
  const sharer = (tenantId: string) =>
    tenantId === ownId ? "You" : (names.get(tenantId) ?? "A member");
  return rows.map((assignment: r<SharedAssignment>, index: number) => ({
    key: assignment.assignmentId,
    assignment,
    title: `${sharer(assignment.memberTenantId)}: ${assignment.mode === "select_all" ? "all chats" : "one chat"}`,
    subtitle: `Shared ${formatDay(assignment.assignedAt, { now })}`,
    segment: { index, count: rows.length },
  }));
}

/** One item of a chat's memory history: a memory, or a link to what replaced it. */
export type HistoryItem =
  | {
      kind: "memory";
      key: string;
      text: string;
      date: string;
      replacedBy?: string;
      invalid?: string;
      segment: Segment;
    }
  | {
      kind: "replacement";
      key: string;
      /** The memory that replaced it. */
      id: string;
      title: string;
      segment: Segment;
    };

/** The key a memory's item has, so a link to it can bring it into view. */
export function memoryKey(id: string): string {
  return `memory:${id}`;
}

/**
 * The days the memory's messages were sent on, on the phone's calendar: one
 * day, or the first and last ("12 Oct to 14 Oct"). Two instants on the same
 * local day are one day, wherever the server's UTC day would cut them.
 */
function dateLabel(memory: r<MemoryRow>, now: number): string {
  const start = formatDay(memory.sourceStartAt, { now });
  const end = formatDay(memory.sourceEndAt, { now });
  return start === end || end === "" ? start : `${start} to ${end}`;
}

/** What a superseded memory says under its struck words. */
function replacedWords(memory: r<MemoryRow>): string {
  const count = memory.replacements.length;
  if (count === 0) return "Replaced by a newer memory.";
  return count === 1
    ? "Replaced by the memory below."
    : "Replaced by the memories below.";
}

/** One memory's items: the memory, then a link to each memory that replaced it. */
function memoryItems(memory: r<MemoryRow>, now: number) {
  const superseded = memory.status === "superseded";
  return [
    {
      kind: "memory" as const,
      key: memoryKey(memory.id),
      text: memory.text,
      date: dateLabel(memory, now),
      ...(superseded ? { replacedBy: replacedWords(memory) } : {}),
      ...(memory.status === "invalidated"
        ? { invalid: invalidationText(memory.reasons) }
        : {}),
    },
    ...(superseded
      ? memory.replacements.map(
          (replacement: r<{ id: string; text: string | null }>) => ({
            kind: "replacement" as const,
            key: `${memory.id}:replaced:${replacement.id}`,
            id: replacement.id,
            title: `Replaced by: ${replacement.text ?? "a memory further down the list"}`,
          }),
        )
      : []),
  ];
}

/**
 * A chat's memories newest first, with their history (C31), as one group: a
 * superseded memory is struck through and followed by a link to each memory
 * that replaced it; an invalidated one says why.
 */
export function historyItems(
  rows: readonly r<MemoryRow>[],
  now: number,
): readonly HistoryItem[] {
  const items = rows.flatMap((memory: r<MemoryRow>) =>
    memoryItems(memory, now),
  );
  return items.map((item, index: number): HistoryItem => ({
    ...item,
    segment: { index, count: items.length },
  }));
}
