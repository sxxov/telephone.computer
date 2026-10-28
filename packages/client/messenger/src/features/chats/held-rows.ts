import { SourceNetwork } from "@common/contracts/source";
import { type } from "arktype";
import { useEffect, useMemo, useState } from "react";
import {
  badgeCap,
  chatNameParts,
  formatTimeOrDay,
  networkLabel,
} from "../../lib";
import { HELD_CHAT_ROWS, HELD_PREVIEW_CHARS } from "../../limits";
import type { GroupView } from "../groups/view";
import { lastKnown } from "../last-known";
import { previewText } from "./format";
import type { ChatListRow } from "./merge";
import type { ChatRowData } from "./row";

/** The view whose first screen of rows the phone keeps: All, which is where every launch starts. */
const VIEW = "all";

/** One row of the kept first screen, as written to the phone and read back (validated once, here). */
const HeldRecord = type({
  chatKey: "string > 0",
  network: SourceNetwork,
  title: "string",
  "note?": "string",
  "account?": "string",
  preview: "string",
  "sender?": "string",
  "sentAt?": "string",
  unread: "number.integer >= 0",
  kind: "'person' | 'group'",
  /** The photo's media handle; the file is read once the phone's connection is open. */
  avatar: "string | null",
});
type HeldRecord = typeof HeldRecord.infer;

/**
 * A chat the list draws from the phone's kept copy of its first screen, before the phone's own read answers (C146): its
 * name, preview, time and count are the ones the last run drew, and its photo is an empty plate until the read gives
 * the file. It carries no connection, so it reads nothing; the live row with the same key replaces it in place.
 */
export type HeldChatRow = HeldRecord & { readonly held: true };

/** A chat row of the list: one the phone has read, or one it kept from its last run. */
export type ChatsRow = ChatListRow | HeldChatRow;

export function isHeld<Row extends r<ChatsRow>>(
  row: Row,
): row is Extract<Row, { readonly held: true }> {
  return row.held === true;
}

/** The list's key of a row: the same for a held row and the live row that replaces it, so one is drawn over the other. */
export function rowKey(row: r<ChatsRow>): string {
  const network = isHeld(row) ? row.network : row.summary.network;
  return `${network}:${row.chatKey}`;
}

/** What is kept of a chat: its words as the row shows them, the preview cut to one line's worth. */
function heldRecord(row: r<ChatListRow>): HeldRecord {
  const { summary } = row;
  const name = chatNameParts(summary);
  const preview = previewText(summary.lastEvent);
  return {
    chatKey: row.chatKey,
    network: summary.network,
    title: name.main,
    ...(name.note === undefined ? {} : { note: name.note }),
    ...(row.accountLabel === null ? {} : { account: row.accountLabel }),
    preview: preview.slice(0, HELD_PREVIEW_CHARS),
    ...(summary.lastSender === null ? {} : { sender: summary.lastSender }),
    ...(summary.lastEvent === null ? {} : { sentAt: summary.lastEvent.sentAt }),
    unread: summary.unreadCount,
    kind: summary.kind === "group" ? "group" : "person",
    avatar: summary.avatar,
  };
}

/** The JSON the phone keeps for these rows: the first screen of them. */
function encodeHeldRows(rows: readonly r<ChatListRow>[]): string {
  return JSON.stringify(rows.slice(0, HELD_CHAT_ROWS).map(heldRecord));
}

/** What the phone kept: JSON text of rows in the shape above. */
const KeptRows = type("string.json.parse").pipe(HeldRecord.array());

/** The rows the phone kept; none when nothing was kept or what was kept is not in this shape (another build wrote it). */
function decodeHeldRows(json: string | null): readonly HeldChatRow[] {
  if (json === null) return [];
  const rows = KeptRows(json);
  // Kept text that is not JSON, or one row of another shape, is the same as nothing kept: the live read draws the list.
  if (rows instanceof type.errors) return [];
  return rows.map((record: r<HeldRecord>) => ({ ...record, held: true }));
}

/** The chat's whole name as a screen reader says it: its main part and its note. */
const spokenName = (row: r<HeldChatRow>): string =>
  row.note === undefined ? row.title : `${row.title} ${row.note}`;

/** A held row as the kit's chat row shows it: the words `chatRowData` gives the live row, the photo an empty plate when it has one. */
export function heldRowData(row: r<HeldChatRow>, now: number): ChatRowData {
  const time =
    row.sentAt === undefined ? undefined : formatTimeOrDay(row.sentAt, { now });
  const sender = row.sender === undefined ? "" : `${row.sender}: `;
  return {
    title: row.title,
    ...(row.note === undefined ? {} : { note: row.note }),
    ...(row.account === undefined ? {} : { account: row.account }),
    preview: row.preview,
    ...(row.sender === undefined ? {} : { sender: row.sender }),
    ...(time === undefined ? {} : { time }),
    unread: row.unread,
    avatar: {
      name: spokenName(row),
      badge: row.network,
      kind: row.kind,
      ...(row.avatar === null ? {} : { photoPending: true }),
    },
    accessibilityLabel: [
      spokenName(row),
      networkLabel(row.network),
      ...(row.account === undefined ? [] : [row.account]),
      ...(row.unread > 0 ? [`${badgeCap(row.unread)} unread`] : []),
      // A chat with no message says neither a preview nor a time.
      ...(time === undefined ? [] : [`${sender}${row.preview}`, time]),
    ].join(", "),
  };
}

/**
 * What a kept row said, when the phone's own row now says something else: the data to fade out. Null when the read left
 * the words as they were (it is then the same row with its photo arriving, never a fade between two that look alike).
 */
export function handoffFrom(
  kept: r<ChatRowData>,
  now: r<ChatRowData>,
): r<ChatRowData> | null {
  const same =
    kept.title === now.title &&
    kept.note === now.note &&
    kept.account === now.account &&
    kept.preview === now.preview &&
    kept.sender === now.sender &&
    kept.time === now.time &&
    kept.unread === now.unread &&
    kept.avatar.name === now.avatar.name;
  return same ? null : kept;
}

/** What the list waits on, as the screen knows it. */
type ListReading = {
  reading: "reading" | "overdue" | null;
  /** The connections are opening or a Space's chats are being checked. */
  settling: boolean;
  hasMore: boolean;
  loadingMore: boolean;
};

/**
 * Whether the list's content is still being decided with `rows` drawn (the connections opening, a Space's chats being
 * checked, the first read, or pages the list waits on): placeholders then, and the empty state only once the answer is
 * empty. A list with rows is never waiting, and one past its read budget is not either (it offers Try again).
 */
export function listWaiting(list: r<ListReading>, rows: number): boolean {
  return (
    rows === 0 &&
    list.reading !== "overdue" &&
    (list.reading === "reading" ||
      list.settling ||
      list.hasMore ||
      list.loadingMore)
  );
}

/** What `useHeldRows` is told of the list's first read. */
export type HeldRowsInput = {
  view: r<GroupView>;
  /** The rows the phone has read. */
  rows: readonly r<ChatListRow>[];
  /** The list's first read has not answered (its placeholders would be drawn). */
  waiting: boolean;
  /** An empty answer is the real one: the connections are ready and none failed (an unavailable network is not "no chats"). */
  trusted: boolean;
};

/**
 * The rows Chats draws (C146): the phone's own while it has read them, else the first screen the last run kept, so the
 * first frame of a cold start is real rows and the read replaces only what changed, in place. When the read answers,
 * the first screen is kept for the next launch. Only the All view is kept; a Space's rows come from its cached
 * selection and the same list.
 */
export function useHeldRows(input: r<HeldRowsInput>): {
  rows: readonly r<ChatsRow>[];
  held: boolean;
} {
  const all = input.view.kind === "all";
  // Read once when the view is first drawn: what the live read writes later is for the next launch.
  const kept = useMemo(
    () => (all ? decodeHeldRows(lastKnown.chatRows(VIEW)) : []),
    [all],
  );
  const held =
    all && input.rows.length === 0 && input.waiting && kept.length > 0;
  const json = useMemo(() => encodeHeldRows(input.rows), [input.rows]);
  const keep =
    all && !input.waiting && (input.rows.length > 0 || input.trusted);
  useEffect(() => {
    if (keep) lastKnown.setChatRows(VIEW, json);
  }, [keep, json]);
  return { rows: held ? kept : input.rows, held };
}

const ROWS_NAME = "chats.rows";

/**
 * How many rows the list last had (at most a screen of them, `LastKnownStore.setRows`), for the placeholders of a list that has
 * no rows to draw: they number what the list will have, so the rows that arrive take their places and nothing is removed
 * under them. Undefined for a list the phone never read (its placeholders fill the page) and for one that was empty.
 * Taken once, when the list is first drawn; kept when the first read answers.
 */
export function useRememberedRowCount(
  answered: boolean,
  count: number,
): number | undefined {
  const [kept] = useState(() => lastKnown.rows(ROWS_NAME, 0));
  useEffect(() => {
    if (answered) lastKnown.setRows(ROWS_NAME, count);
  }, [answered, count]);
  return kept > 0 ? kept : undefined;
}
