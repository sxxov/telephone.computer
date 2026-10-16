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

/** "Family Space": a Space's name as a memory names where it is shared. */
export function spaceLabel(name: string): string {
  return /\bspace$/iu.test(name.trim()) ? name.trim() : `${name.trim()} Space`;
}
