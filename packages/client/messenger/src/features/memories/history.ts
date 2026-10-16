import type {
  AssignmentsPage,
  InvalidationReason,
  MemoryItem,
  MemoryPage,
  SharedAssignment,
} from "./requests";

/** A memory with the loaded memories that replaced it. */
export type MemoryRow = MemoryItem & {
  /** Each replacement's text when it is loaded; null when it is not yet. */
  readonly replacements: readonly { id: string; text: string | null }[];
};

/** A browser list as far as its pages were read. */
export type PagedList<T> =
  | { kind: "loading" }
  | { kind: "ready"; rows: readonly T[] }
  /** Access changed while paging: the list starts again from its first page. */
  | { kind: "changed" }
  | { kind: "unavailable"; text: string };

const unavailableText = {
  not_authorized: "You no longer have access to this group's memories.",
  not_found: "This chat is no longer shared with the group.",
  unsupported: "This version of the app cannot show these memories.",
} as const;

const reasonText: Record<InvalidationReason, string> = {
  source_deleted: "a message it cites was deleted",
  source_edited: "a message it cites was edited",
  user_deleted: "you deleted it",
};

/** Why an invalidated memory is no longer used (C31, C33). */
export function invalidationText(
  reasons: readonly InvalidationReason[],
): string {
  return `No longer used: ${reasons.map((reason: InvalidationReason) => reasonText[reason]).join(", and ")}.`;
}

/**
 * Pages of one access epoch: a page from another epoch, or one that answered
 * `access_changed`, means access changed while paging (P3-05).
 */
function sameEpoch<P extends { kind: string; accessEpoch?: number | null }>(
  pages: readonly r<P>[],
  kind: string,
): PagedList<never> | null {
  const first = pages[0];
  if (first === undefined) return { kind: "loading" };
  for (const page of pages) {
    if (page.kind === "access_changed") return { kind: "changed" };
    if (page.kind !== kind) {
      if (page === first)
        return {
          kind: "unavailable",
          text: unavailableText[page.kind as keyof typeof unavailableText],
        };
      return { kind: "changed" };
    }
    if (page.accessEpoch !== first.accessEpoch) return { kind: "changed" };
  }
  return null;
}

/**
 * The memories read so far, newest first. A superseded memory names the
 * loaded memories that replaced it, so the browser links them (C31).
 */
export function memoryList(
  pages: readonly r<MemoryPage>[] | undefined,
): PagedList<MemoryRow> {
  const settled = sameEpoch(pages ?? [], "memories");
  if (settled !== null) return settled;
  const items = (pages ?? []).flatMap((page: r<MemoryPage>) =>
    page.kind === "memories" ? page.items : [],
  );
  const texts = new Map(
    items.map((memory: r<MemoryItem>) => [memory.id, memory.text]),
  );
  return {
    kind: "ready",
    rows: items.map((memory: r<MemoryItem>) => ({
      ...memory,
      replacements: memory.supersededBy.map((id: string) => ({
        id,
        text: texts.get(id) ?? null,
      })),
    })),
  };
}

/** The shared assignments read so far, newest first. */
export function assignmentList(
  pages: readonly r<AssignmentsPage>[] | undefined,
): PagedList<SharedAssignment> {
  const settled = sameEpoch(pages ?? [], "assignments");
  if (settled !== null) return settled;
  return {
    kind: "ready",
    rows: (pages ?? []).flatMap((page: r<AssignmentsPage>) =>
      page.kind === "assignments" ? page.items : [],
    ),
  };
}
