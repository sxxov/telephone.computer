import type { SourceNetwork } from "@common/contracts/source";
import { networkLabel } from "../chats/format";
import type { FoundMemory } from "./found";
import type { Citation } from "./requests";

/**
 * Whose memory a result is: the person's own, or one a member shared into a Space (`tenantId` names the member
 * when the memory is read again by id).
 */
export type MemoryOwner =
  | { readonly kind: "own" }
  | {
      readonly kind: "shared";
      readonly name: string;
      readonly tenantId: string;
    };

/**
 * The chat a memory came from, as the phone names it. The key is null for a conversation the person only sees
 * through a Space (they have no chat of it). The network is null only when the server knows no chat; its badge
 * is then left out.
 */
export type MemoryChat = {
  readonly chatKey: string | null;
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
   * null while none is in use. The memory is shown struck through.
   */
  readonly replacedBy: { readonly text: string | null } | null;
};

/** What a chat the phone does not list is called: by its network, since chat names stay on the phones. */
function unlistedTitle(network: SourceNetwork | null): string {
  return network === null ? "Chat" : `${networkLabel(network)} chat`;
}

/**
 * The chat a found memory is from: the phone's own name for the chat when the person has it listed, else
 * what the network says (a conversation only a Space shows has no name here).
 */
export function chatOfFound(
  found: r<FoundMemory>,
  listed: ReadonlyMap<string, r<MemoryChat>>,
): MemoryChat {
  const { key, network } = found.chat;
  const own = key === null ? undefined : listed.get(key);
  return own === undefined
    ? { chatKey: key, network, title: unlistedTitle(network) }
    : { ...own };
}

/**
 * A found memory as a result. A memory a source change invalidated or the person deleted is not a result:
 * Search never shows what is no longer used. A replaced one stays, with what replaced it.
 */
export function memoryResultOf(
  found: r<FoundMemory>,
  chat: r<MemoryChat>,
): MemoryResult | null {
  if (found.status === "invalidated") return null;
  return {
    id: found.id,
    text: found.text,
    owner:
      found.owner.kind === "own"
        ? { kind: "own" }
        : {
            kind: "shared",
            name: found.owner.name,
            tenantId: found.owner.tenantId,
          },
    chat: { ...chat },
    at: found.sourceStartAt,
    spaceName: found.space === null ? null : found.space.name,
    citations: found.citations,
    replacedBy:
      found.status === "superseded"
        ? {
            text: found.replacedBy === null ? null : found.replacedBy.text,
          }
        : null,
  };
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

/** How a date is read: the phone's own locale and time zone unless a caller names them (tests do). */
export type DateFormat = {
  readonly locale?: string;
  readonly timeZone?: string;
};

function zoned(format: r<DateFormat>, options: r<Intl.DateTimeFormatOptions>) {
  return new Intl.DateTimeFormat(format.locale, {
    ...options,
    ...(format.timeZone === undefined ? {} : { timeZone: format.timeZone }),
  });
}

/** A time as milliseconds since the epoch: an ISO string is read, a number is one already; NaN when unreadable. */
function instantOf(time: string | number): number {
  return typeof time === "number" ? time : Date.parse(time);
}

/** The calendar year of an instant on the phone's clock, as a number whatever the locale's digits. */
function yearOf(time: number, format: r<DateFormat>): number {
  const parts = new Intl.DateTimeFormat("en-u-nu-latn", {
    year: "numeric",
    ...(format.timeZone === undefined ? {} : { timeZone: format.timeZone }),
  }).formatToParts(time);
  return Number(parts.find((part) => part.type === "year")?.value);
}

/**
 * The day a message or memory is from, on the phone's own calendar: the day,
 * and the month in the phone's language ("12 Oct"), with the year when it is
 * not this year ("12 Oct 2025"); "" when the time is unreadable.
 */
export function dayLabel(
  sentAt: string | number,
  now: number,
  format: r<DateFormat> = {},
): string {
  const sent = instantOf(sentAt);
  if (Number.isNaN(sent)) return "";
  const withYear = yearOf(sent, format) !== yearOf(now, format);
  return zoned(format, {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
  }).format(sent);
}

/**
 * A cited message's day and its time on the phone's clock ("12 Oct, 9:03 am"
 * or "12 Oct, 09:03", as the phone's region writes it).
 */
export function dayTimeLabel(
  sentAt: string | number,
  now: number,
  format: r<DateFormat> = {},
): string {
  const day = dayLabel(sentAt, now, format);
  if (day === "") return "";
  const time = zoned(format, { timeStyle: "short" }).format(instantOf(sentAt));
  return `${day}, ${time}`;
}

/** "Family Space": a Space's name as a memory names where it is shared. */
export function spaceLabel(name: string): string {
  return /\bspace$/iu.test(name.trim()) ? name.trim() : `${name.trim()} Space`;
}
