import { MEMORY_SEARCH_QUERY_MAX_LENGTH } from "@common/contracts/limits";
import type { TimelineEvent } from "@common/contracts/native/read-model";

/** The newest and oldest local sequences on screen, as the timeline reports them. */
export type VisibleRange = { newest: string; oldest: string };

/**
 * The messages whose memories to read: those on screen, widened to whole
 * blocks of `span` sequence numbers, so scrolling inside a block repeats the
 * same request and an older page arriving above shifts nothing. Each message
 * id once, oldest first.
 */
export function memoryWindowIds(
  events: readonly r<TimelineEvent>[],
  range: r<VisibleRange> | null,
  span: number,
): readonly string[] {
  if (range === null) return [];
  const size = BigInt(span);
  const low = (BigInt(range.oldest) / size) * size;
  const high = (BigInt(range.newest) / size + 1n) * size;
  const ids = new Set<string>();
  for (const event of events) {
    const sequence = BigInt(event.sequence);
    if (sequence >= low && sequence < high) ids.add(event.messageId);
  }
  return [...ids];
}

/** One memory a popover shows: its text when it is known, and whose it is. */
export type MemoryEntry = {
  id: string;
  /** Null for a memory of another member's, whose text this phone cannot read. */
  text: string | null;
  owner: "yours" | "shared";
};

/** How many memories a popover shows: the first in full, the second fading out. */
const SHOWN = 2;

/**
 * The first memories of a message. `owned` holds the text of the caller's own
 * memories read so far; an id not in it belongs to another member of a Space
 * the chat is shared with.
 */
export function memoryEntries(
  memoryIds: readonly string[],
  owned: ReadonlyMap<string, string>,
  shown: number = SHOWN,
): readonly MemoryEntry[] {
  return memoryIds.slice(0, shown).map((id: string): MemoryEntry => {
    const text = owned.get(id);
    return text === undefined
      ? { id, text: null, owner: "shared" }
      : { id, text, owner: "yours" };
  });
}

/**
 * What to ask the memory search to find a message's memories: the message's own
 * text (a memory is derived from it), cut to what the search takes; nothing for
 * a message without text.
 */
export function memoryQuery(messageText: string): string {
  return messageText.trim().slice(0, MEMORY_SEARCH_QUERY_MAX_LENGTH);
}

/** The text of the caller's own memories among `ids`, from the memories read so far. */
export function ownedTexts(
  rows: readonly r<{ id: string; text: string }>[],
  ids: readonly string[],
): ReadonlyMap<string, string> {
  const owned = new Map<string, string>();
  for (const row of rows) if (ids.includes(row.id)) owned.set(row.id, row.text);
  return owned;
}

/** What a memory whose text this phone cannot read says. */
export const SHARED_MEMORY_TEXT = "A memory shared with your Space";

/** The owner chip of a memory: "Yours", or "Shared" for another member's. */
export function ownerChip(entry: r<MemoryEntry>): {
  label: string;
  tone: "tint" | "neutral";
} {
  return entry.owner === "yours"
    ? { label: "Yours", tone: "tint" }
    : { label: "Shared", tone: "neutral" };
}
