import { NATIVE_PAGE_MAX } from "@common/contracts/limits";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { MemoryBrief } from "../memories/actions";

/** The newest and oldest local sequences on screen, as the timeline reports them. */
export type VisibleRange = { newest: string; oldest: string };

/**
 * Where the list opens before it has reported what is on screen: at its newest message, so the newest block's memories,
 * reactions and stars are read with the first page and are in the first paint (OWN-6) rather than after it.
 */
export function openingRange(
  events: readonly r<TimelineEvent>[],
): VisibleRange | null {
  let newest: bigint | null = null;
  for (const event of events) {
    const sequence = BigInt(event.sequence);
    if (newest === null || sequence > newest) newest = sequence;
  }
  return newest === null
    ? null
    : { newest: String(newest), oldest: String(newest) };
}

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

/** The ids in reads of at most one page each, in order and none dropped (the contract takes one page per read). */
export function pagesOf(
  ids: readonly string[],
): readonly (readonly string[])[] {
  const pages: (readonly string[])[] = [];
  for (let at = 0; at < ids.length; at += NATIVE_PAGE_MAX)
    pages.push(ids.slice(at, at + NATIVE_PAGE_MAX));
  return pages;
}

/** One memory a popover shows: its text and whose it is (`ownerId` names another member, for the Sources read). */
export type MemoryEntry = {
  id: string;
  text: string;
  owner: "yours" | "shared";
  ownerId: string | null;
};

/** How many memories a popover shows: the first in full, the second fading out. */
const SHOWN = 2;

/**
 * The first memories of a message, as the server listed them with their text and owner (P3-20): another
 * member's text is readable here because the Space shares it with the person; their messages never are.
 */
export function memoryEntries(
  memories: readonly r<MemoryBrief>[],
  shown: number = SHOWN,
): readonly MemoryEntry[] {
  return memories.slice(0, shown).map((memory: r<MemoryBrief>): MemoryEntry =>
    memory.owner.kind === "own"
      ? { id: memory.id, text: memory.text, owner: "yours", ownerId: null }
      : {
          id: memory.id,
          text: memory.text,
          owner: "shared",
          ownerId: memory.owner.tenantId,
        },
  );
}

/** The owner chip of a memory: "Yours", or "Shared" for another member's. */
export function ownerChip(entry: r<MemoryEntry>): {
  label: string;
  tone: "tint" | "neutral";
} {
  return entry.owner === "yours"
    ? { label: "Yours", tone: "tint" }
    : { label: "Shared", tone: "neutral" };
}
