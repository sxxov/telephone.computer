import { beforeEach, expect, test } from "bun:test";
import type { ChatSummary } from "@common/contracts/native/read-model";
import {
  handoffFrom,
  heldRowData,
  isHeld,
  listWaiting,
  rowKey,
  useHeldRows,
  useRememberedRowCount,
  type HeldChatRow,
  type ChatsRow,
} from "../../../packages/client/messenger/src/features/chats/held-rows";
import { lastKnown } from "../../../packages/client/messenger/src/features/last-known";
import { chatRowData } from "../../../packages/client/messenger/src/features/chats/row";
import {
  HELD_CHAT_ROWS,
  HELD_PREVIEW_CHARS,
} from "../../../packages/client/messenger/src/limits";
import { chatWith, rowsOf } from "./chats.support";
import { message } from "./read-model.support";
import { createElement, mount } from "./ui.support";

// Chats draws the first screen of rows the phone kept from its last run in its first frame, while the phone's own read is
// out, and the read replaces only what changed, in place (C146, LAUNCH-6). The words are the ones the live row shows.

const NOW = Date.parse("2026-10-12T12:00:00Z");
const ALL = { kind: "all" } as const;

const CHATS: readonly ChatSummary[] = [
  chatWith(1, 50, { title: "Mum", unreadCount: 2, avatar: "photo-mum" }),
  chatWith(2, 40, {
    title: "Tan family",
    kind: "group",
    lastSender: "Wei Jie",
    lastEvent: message(40, { text: "明天几点到？" }),
  }),
  chatWith(3, 30, { title: "+60 12-345 6789 ~Ben", titleNote: "~Ben" }),
  chatWith(4, 20, { title: "Quiet", lastEvent: null }),
];

beforeEach(() => {
  lastKnown.forget();
  // The remembered row count outlives a sign-out; each test starts with a list the phone never read.
  lastKnown.setRows("chats.rows", 0);
});

/** A screen's use of the rows: what it was given, as the rig renders it. */
function Probe(props: r<Record<string, unknown>>) {
  const shown = useHeldRows(props.input as Parameters<typeof useHeldRows>[0]);
  const count = useRememberedRowCount(
    props.answered as boolean,
    props.count as number,
  );
  return createElement("View", {
    held: shown.held,
    rows: shown.rows,
    skeletonRows: count,
  });
}

type Drawn = {
  held: boolean;
  rows: readonly r<ChatsRow>[];
  skeletonRows?: number;
};
const propsOf = (tree: unknown) => (tree as { props: Drawn }).props;
/** The rows of a first frame, which are the kept ones. */
function keptRows(tree: unknown): readonly HeldChatRow[] {
  return propsOf(tree).rows.map((row: r<ChatsRow>) => {
    if (!isHeld(row)) throw new Error("A live row where a kept one is drawn");
    return row as HeldChatRow;
  });
}

type Input = r<Record<string, unknown>>;
const waiting: Input = { view: ALL, rows: [], waiting: true, trusted: false };

function drawn(input: Input, answered = false, count = 0) {
  const mounted = mount(Probe, { input, answered, count });
  mounted.flush();
  return mounted;
}

/** The phone's read answered with these chats: the list drew them, and kept the first screen for the next launch. */
function readAs(chats: readonly ChatSummary[]) {
  const rows = rowsOf(chats);
  drawn({ view: ALL, rows, waiting: false, trusted: true }, true, rows.length);
  return rows;
}

/** The next cold start's first frame, before the phone has read anything. */
function coldStart() {
  return mount(Probe, { input: waiting, answered: false, count: 0 });
}

test("a row kept from the last run says what the live row says: the name and its note, the preview, the sender, the time, the count, the spoken label", () => {
  const live = readAs(CHATS);
  const kept = keptRows(coldStart().tree);
  expect(kept).toHaveLength(4);
  kept.forEach((held, index) => {
    const now = chatRowData(live[index]!, NOW);
    const then = heldRowData(held, NOW);
    // Only the photo differs: a kept row has no connection to read it through, so its plate is empty while it has one.
    expect({ ...then, avatar: undefined }).toEqual({
      ...now,
      avatar: undefined,
    });
    expect(then.avatar.name).toBe(now.avatar.name);
    expect(then.avatar.badge).toBe(now.avatar.badge);
    expect(then.avatar.kind).toBe(now.avatar.kind);
    expect(rowKey(held)).toBe(rowKey(live[index]!));
  });
  const [mum, family] = kept;
  expect(heldRowData(mum!, NOW).avatar.photoPending).toBe(true);
  expect(heldRowData(family!, NOW).avatar.photoPending).toBeUndefined();
  // The time is worked out at the draw, from the clock then: minutes after it was sent it reads as a time, days after as a day.
  const sent = Date.parse(live[0]!.summary.lastEvent!.sentAt);
  const soon = heldRowData(mum!, sent + 60_000).time;
  expect(soon).toBe(chatRowData(live[0]!, sent + 60_000).time);
  expect(heldRowData(mum!, sent + 3 * 86_400_000).time).not.toBe(soon);
});

test("a kept row the phone's read changed fades out over the new one; one it left as it was is the same row, with no fade", () => {
  const live = readAs(CHATS);
  const mum = keptRows(coldStart().tree)[0]!;
  const was = heldRowData(mum, NOW);
  // The same words, the photo now read: nothing to hand over.
  expect(handoffFrom(was, chatRowData(live[0]!, NOW))).toBeNull();
  // A new message, a new count, a new name: the words the last run drew are what fades out.
  for (const changed of [
    chatWith(1, 55, { title: "Mum", unreadCount: 2, avatar: "photo-mum" }),
    chatWith(1, 50, { title: "Mum", unreadCount: 3, avatar: "photo-mum" }),
    chatWith(1, 50, { title: "Mummy", unreadCount: 2, avatar: "photo-mum" }),
  ]) {
    const now = chatRowData(rowsOf([changed])[0]!, NOW);
    expect(handoffFrom(was, now)).toBe(was);
  }
});

test("only the first screen is kept, each preview cut to one line's worth; the full text is never kept", () => {
  const long = "x".repeat(HELD_PREVIEW_CHARS * 3);
  readAs(
    Array.from({ length: HELD_CHAT_ROWS + 5 }, (_, index) =>
      chatWith(index + 1, 100 - index, {
        lastEvent: message(100 - index, { text: long }),
      }),
    ),
  );
  const kept = keptRows(coldStart().tree);
  expect(kept).toHaveLength(HELD_CHAT_ROWS);
  expect(heldRowData(kept[0]!, NOW).preview).toHaveLength(HELD_PREVIEW_CHARS);
  expect(lastKnown.chatRows("all")).not.toContain(long);
});

test("what was kept in another shape, or not at all, is no rows: the read draws the list", () => {
  expect(propsOf(coldStart().tree).rows).toEqual([]);
  readAs(CHATS);
  const good = JSON.parse(lastKnown.chatRows("all") ?? "[]") as object[];
  for (const bad of [
    "not json",
    "{}",
    // One row that is not a row throws out the lot: half a screen of a stale shape is worse than placeholders.
    JSON.stringify([good[0], { chatKey: "x" }]),
    JSON.stringify([{ ...good[0], network: "sms" }]),
  ]) {
    lastKnown.setChatRows("all", bad);
    const mounted = coldStart();
    expect(propsOf(mounted.tree).rows).toEqual([]);
    expect(propsOf(mounted.tree).held).toBe(false);
  }
});

test("a cold start draws the kept rows in the first frame while the read is out, and the read's rows replace them under the same keys", () => {
  const live = readAs(CHATS);
  const mounted = coldStart();
  // The very first render, before any effect has run: real rows, not placeholders.
  expect(propsOf(mounted.tree).held).toBe(true);
  expect(propsOf(mounted.tree).rows.map(rowKey)).toEqual(live.map(rowKey));
  // The phone's read answers with one chat changed and one gone: the rows are the phone's own, the same keys in place.
  const answered = rowsOf([
    CHATS[0]!,
    chatWith(2, 45, {
      title: "Tan family",
      kind: "group",
      lastSender: "Wei Jie",
    }),
    CHATS[2]!,
  ]);
  mounted.update({
    input: { view: ALL, rows: answered, waiting: false, trusted: true },
    answered: true,
    count: 3,
  });
  expect(propsOf(mounted.tree).held).toBe(false);
  expect(propsOf(mounted.tree).rows).toBe(answered);
  mounted.flush();
  // What the read drew is what the next launch draws first.
  expect(propsOf(coldStart().tree).rows).toHaveLength(3);
});

test("a list the phone never read draws placeholders, at the count the list last had when it is known", () => {
  const first = drawn(waiting);
  expect(propsOf(first.tree).held).toBe(false);
  expect(propsOf(first.tree).rows).toEqual([]);
  expect(propsOf(first.tree).skeletonRows).toBeUndefined();
  // The first read answers with 5 chats; the person signs out, so no rows are kept, but the count says nothing of a person.
  readAs(
    Array.from({ length: 5 }, (_, index) => chatWith(index + 1, 50 - index)),
  );
  lastKnown.forget();
  const next = drawn(waiting);
  expect(propsOf(next.tree).rows).toEqual([]);
  expect(propsOf(next.tree).skeletonRows).toBe(5);
});

test("an empty answer clears the kept rows only when it is the real one: an unavailable network is not no chats", () => {
  readAs(CHATS);
  drawn({ view: ALL, rows: [], waiting: false, trusted: false });
  expect(propsOf(coldStart().tree).rows).toHaveLength(4);
  drawn({ view: ALL, rows: [], waiting: false, trusted: true });
  expect(propsOf(coldStart().tree).rows).toEqual([]);
});

test("a Space's rows are never held or kept, and an answered list shows its own rows whatever was kept", () => {
  readAs(CHATS);
  const space = drawn({
    view: { kind: "paid", groupId: "g1" },
    rows: [],
    waiting: true,
    trusted: false,
  });
  expect(propsOf(space.tree).held).toBe(false);
  const own = rowsOf([chatWith(9, 5)]);
  const settled = drawn({
    view: ALL,
    rows: own,
    waiting: false,
    trusted: true,
  });
  expect(propsOf(settled.tree).held).toBe(false);
  expect(propsOf(settled.tree).rows).toBe(own);
});

test("signing out removes the kept rows with the other answers", () => {
  readAs(CHATS);
  lastKnown.forget();
  expect(lastKnown.chatRows("all")).toBeNull();
  expect(propsOf(coldStart().tree).rows).toEqual([]);
});

test("the list waits only with no rows, and not once past its read budget", () => {
  const reading = {
    reading: "reading",
    settling: false,
    hasMore: false,
    loadingMore: false,
  } as const;
  expect(listWaiting(reading, 0)).toBe(true);
  expect(listWaiting(reading, 3)).toBe(false);
  expect(listWaiting({ ...reading, reading: "overdue" }, 0)).toBe(false);
  expect(listWaiting({ ...reading, reading: null, settling: true }, 0)).toBe(
    true,
  );
  expect(listWaiting({ ...reading, reading: null }, 0)).toBe(false);
});
