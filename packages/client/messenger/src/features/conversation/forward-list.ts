import type { SourceNetwork } from "@common/contracts/source";
import { chatTitle, networkLabel, reading } from "../../lib";
import type { ChatListRow } from "../chats/merge";
import { chatSections, type ChooserSection } from "../groups/chooser";
import type { ForwardPlan } from "./forward";
import { chatsMatching } from "./forward-search";

/** A chat as the picker lists it (the kit's `SelectableList` item). */
type ForwardItem = {
  key: string;
  name: string;
  subtitle: string;
  badge: SourceNetwork;
  kind: "person" | "group";
  /** The letter the chat sorts under, as Choose Chats' list has it (AD1-19). */
  group: string;
  /** The chat the message came from: listed, so the person sees it is there, but it cannot be picked. */
  disabled: boolean;
};

/** What the picker's list says it is doing (the kit's `ListStatus`). */
type ForwardStatus =
  | { state: "loading" | "empty"; label: string }
  | { state: "failed"; label: string; onRetry: () => void }
  | { state: "more"; label: string; onMore: () => void };

/** What the list says when the first read of the chats is past its budget. */
const OVERDUE = "Reading your chats is taking longer than it should.";

/** The key a chat has in the picker: its network too, since two networks can hold the same chat key. */
export function forwardKey(row: r<ChatListRow>): string {
  return `${row.summary.network}:${row.chatKey}`;
}

/** The chat's second line: its chat app, and "Group" before it for a group chat; the chat the message is from says so. */
function support(row: r<ChatListRow>, source: boolean): string {
  if (source) return "The message is from this chat";
  const app = networkLabel(row.summary.network);
  return row.summary.kind === "group" ? `Group · ${app}` : app;
}

/**
 * The chats the message can go to, as the picker lists them, the way Choose
 * Chats lists its chats (AD1-19): the loaded chats whose title has what the
 * person searched, in name order under the letter each starts with. The chat
 * the message came from is listed too, but off (it is already there).
 */
export function forwardItems(
  rows: readonly r<ChatListRow>[],
  query: string,
  sourceChatKey: string,
): readonly ForwardItem[] {
  return chatSections(chatsMatching(rows, query), "").flatMap(
    (section: r<ChooserSection>) =>
      section.rows.map((row: r<ChatListRow>): ForwardItem => {
        const source = row.chatKey === sourceChatKey;
        return {
          key: forwardKey(row),
          name: chatTitle(row.summary),
          subtitle: support(row, source),
          badge: row.summary.network,
          kind: row.summary.kind === "group" ? "group" : "person",
          group: section.letter,
          disabled: source,
        };
      }),
  );
}

/** How the chat list reads, as the picker's status needs it. */
type ForwardRead = {
  /** The chats listed now. */
  count: number;
  /** What the person searched. */
  query: string;
  /** The first read as a wait with a budget. */
  reading: "reading" | "overdue" | null;
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
  onRetry: () => void;
};

/**
 * What the list says in its rows' place or after them: reading, the first
 * read past its budget with Try again, no chat or no match, or more chats to
 * read (a button for assistive technology; scrolling reads them too).
 */
export function forwardStatus(read: r<ForwardRead>): ForwardStatus | undefined {
  const none = read.count === 0;
  if (none && read.reading === "overdue")
    return { state: "failed", label: OVERDUE, onRetry: read.onRetry };
  if (read.loadingMore || (none && read.reading === "reading"))
    return {
      state: "loading",
      label: none ? reading("chats") : "Loading more chats…",
    };
  if (read.hasMore)
    return { state: "more", label: "More chats", onMore: read.onMore };
  if (!none) return undefined;
  return {
    state: "empty",
    label:
      read.query.trim() === ""
        ? "No other chats to forward to."
        : "No chats match.",
  };
}

/** What the picker says above the chats when the message cannot go yet; nothing when it can. */
export function forwardNote(plan: r<ForwardPlan>): string | undefined {
  switch (plan.kind) {
    case "ready":
      return undefined;
    case "preparing":
      return "Getting the file ready…";
    case "empty":
      return "There's nothing in this message to forward.";
    case "unavailable":
      return plan.text;
  }
}
