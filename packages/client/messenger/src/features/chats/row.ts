import {
  badgeCap,
  chatTitle,
  formatTimeOrDay,
  labelMain,
  networkLabel,
} from "../../lib";
import type { SourceNetwork } from "@common/contracts/source";
import { previewText } from "./format";
import type { ChatListRow } from "./merge";

/** What the kit's chat row (`ChatRowProps`) shows of a chat, apart from its photo and its press. */
type ChatRowData = {
  title: string;
  note?: string;
  account?: string;
  preview: string;
  sender?: string;
  time?: string;
  unread: number;
  avatar: {
    name: string;
    badge: SourceNetwork;
    kind: "person" | "group";
  };
  accessibilityLabel: string;
};

/** The name a chat is listed under: a direct chat whose title carries a note keeps the note apart. */
function listedName(row: r<ChatListRow>): string {
  const { summary } = row;
  return summary.titleNote === null || summary.title === null
    ? chatTitle(summary)
    : labelMain({ text: summary.title, note: summary.titleNote });
}

/**
 * What a screen reader says for a chat: the name, the network, the account
 * if named, the unread count, then the newest message and its time. The row
 * is one element on both platforms, so it says what the preview line shows
 * (DR-09: the row said nothing of them).
 */
function spokenRow(row: r<ChatListRow>, now: number): string {
  const { summary, accountLabel } = row;
  const sender = summary.lastSender === null ? "" : `${summary.lastSender}: `;
  return [
    chatTitle(summary),
    networkLabel(summary.network),
    ...(accountLabel === null ? [] : [accountLabel]),
    ...(summary.unreadCount > 0
      ? [`${badgeCap(summary.unreadCount)} unread`]
      : []),
    ...(summary.lastEvent === null
      ? []
      : [
          `${sender}${previewText(summary.lastEvent)}`,
          formatTimeOrDay(summary.lastEvent.sentAt, { now }),
        ]),
  ].join(", ");
}

/**
 * A chat as the kit's chat row shows it (ui.md 3.1): its name with the note
 * and, on a network with several accounts, the account, the newest message
 * (a group's after its sender) and when it came, the unread count, and the
 * avatar with the network at its corner, a group's in the group shape.
 */
export function chatRowData(row: r<ChatListRow>, now: number): ChatRowData {
  const { summary } = row;
  return {
    title: listedName(row),
    ...(summary.titleNote === null ? {} : { note: summary.titleNote }),
    ...(row.accountLabel === null ? {} : { account: row.accountLabel }),
    preview: previewText(summary.lastEvent),
    ...(summary.lastSender === null ? {} : { sender: summary.lastSender }),
    ...(summary.lastEvent === null
      ? {}
      : { time: formatTimeOrDay(summary.lastEvent.sentAt, { now }) }),
    unread: summary.unreadCount,
    avatar: {
      name: chatTitle(summary),
      badge: summary.network,
      kind: summary.kind === "group" ? "group" : "person",
    },
    accessibilityLabel: spokenRow(row, now),
  };
}
