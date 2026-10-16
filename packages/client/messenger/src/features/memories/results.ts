import type { SourceNetwork } from "@common/contracts/source";
import type { Citation, MemoryItem } from "./requests";

/** Whose memory a result is: the person's own, or one a member shared into a Space. */
export type MemoryOwner =
  { readonly kind: "own" } | { readonly kind: "shared"; readonly name: string };

/**
 * The chat a memory came from, as the phone names it. The network is null
 * only when the phone has not listed the chat yet; its badge is then left out.
 */
export type MemoryChat = {
  readonly chatKey: string;
  readonly network: SourceNetwork | null;
  readonly title: string;
};

/** One memory as Search and Sources show it. */
export type MemoryResult = {
  readonly id: string;
  readonly text: string;
  readonly owner: MemoryOwner;
  readonly chat: MemoryChat;
  /** When the evidence was sent: the date on the source chip. */
  readonly at: string;
  /** The Space the memory's chat is shared with; null when it is in none. */
  readonly spaceName: string | null;
  readonly citations: readonly Citation[];
  /**
   * Set when a newer memory replaced this one: the replacement's text, or
   * null while it is not loaded. The memory is shown struck through.
   */
  readonly replacedBy: { readonly text: string | null } | null;
};

/**
 * The person's own memories of one chat as results. A memory the person
 * deleted or a source change invalidated is not a result: Search never shows
 * what is no longer used. A replaced memory stays, with what replaced it.
 */
export function ownMemoryResults(
  items: readonly r<MemoryItem>[],
  chat: r<MemoryChat>,
  spaceName: string | null,
): readonly MemoryResult[] {
  const texts = new Map(
    items.map((item: r<MemoryItem>) => [item.id, item.text] as const),
  );
  return items.flatMap((item: r<MemoryItem>): MemoryResult[] => {
    if (item.status === "invalidated") return [];
    const replacement = item.supersededBy.find((id: string) => texts.has(id));
    return [
      {
        id: item.id,
        text: item.text,
        owner: { kind: "own" },
        chat: { ...chat },
        at: item.sourceStartAt,
        spaceName,
        citations: item.citations,
        replacedBy:
          item.status === "superseded"
            ? {
                text:
                  replacement === undefined
                    ? null
                    : (texts.get(replacement) ?? null),
              }
            : null,
      },
    ];
  });
}

/** "1 source" or "2 sources": what the memory's button says. */
export function sourceCountLabel(count: number): string {
  return count === 1 ? "1 source" : `${String(count)} sources`;
}

/** "Cited from 1 message" or "Cited from 2 messages". */
export function citedFromLabel(count: number): string {
  return `Cited from ${count === 1 ? "1 message" : `${String(count)} messages`}`;
}

/** "Yours" or "Shared by Mei". */
export function ownerLabel(owner: r<MemoryOwner>): string {
  return owner.kind === "own" ? "Yours" : `Shared by ${owner.name}`;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** "12 Oct" this year, "12 Oct 2025" before; "" when the time is unreadable. */
export function dayLabel(sentAt: string, now: number): string {
  const sent = new Date(sentAt);
  if (Number.isNaN(sent.getTime())) return "";
  const day = `${String(sent.getDate())} ${MONTHS[sent.getMonth()] ?? ""}`;
  return sent.getFullYear() === new Date(now).getFullYear()
    ? day
    : `${day} ${String(sent.getFullYear())}`;
}

/** "12 Oct, 9:03": a cited message's day and its time on this phone's clock. */
export function dayTimeLabel(sentAt: string, now: number): string {
  const day = dayLabel(sentAt, now);
  if (day === "") return "";
  const sent = new Date(sentAt);
  return `${day}, ${String(sent.getHours())}:${String(sent.getMinutes()).padStart(2, "0")}`;
}

/**
 * The results of several chats as one list. Newest first when nothing is
 * typed ("Newest memories"). For a query the memory search ranks within one
 * chat only, so chats are interleaved by rank: every chat's best match, then
 * every chat's second best, and so on, each round newest first.
 */
export function mergeMemoryResults(
  lists: readonly (readonly MemoryResult[])[],
  query: string,
): readonly MemoryResult[] {
  const newest = (a: r<MemoryResult>, b: r<MemoryResult>) =>
    Date.parse(b.at) - Date.parse(a.at);
  if (query === "") return lists.flat().sort(newest);
  const rounds = Math.max(0, ...lists.map((list) => list.length));
  const merged: MemoryResult[] = [];
  for (let rank = 0; rank < rounds; rank += 1)
    merged.push(...lists.flatMap((list) => list[rank] ?? []).sort(newest));
  return merged;
}

/** "Family Space": a Space's name as a memory names where it is shared. */
export function spaceLabel(name: string): string {
  return /\bspace$/iu.test(name.trim()) ? name.trim() : `${name.trim()} Space`;
}
