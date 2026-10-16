import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import {
  mergeChats,
  type ChatListRow,
} from "../../../packages/client/messenger/src/features/chats/merge";
import {
  isSelected,
  readSelection,
  selectAll,
  selectionSummary,
  stopFutureChats,
  toggleChat,
  type Selection,
  type SelectionPage,
} from "../../../packages/client/messenger/src/features/groups/selection";
import {
  emptyText,
  isUsableGroup,
  paidMembership,
  unreadIn,
  visibleRows,
  type Membership,
} from "../../../packages/client/messenger/src/features/groups/view";
import { chat, chatKeyOf, connection } from "./read-model.support";

const whatsapp: LocalConnection = { version: 1, ...connection("whatsapp") };

/** The chat list rows of chats 0..count-1, newest first. */
function rows(count: number): readonly r<ChatListRow>[] {
  return mergeChats([
    {
      connection: whatsapp,
      chats: Array.from({ length: count }, (_, index: number) =>
        chat("whatsapp", index, count - index),
      ),
      more: false,
    },
  ]).rows;
}

function keys(list: readonly r<ChatListRow>[]): string[] {
  return list.map((row: r<ChatListRow>) => row.chatKey);
}

function page(
  overrides: r<Partial<Extract<SelectionPage, { kind: "selection" }>>> = {},
): SelectionPage {
  return {
    kind: "selection",
    mode: "explicit",
    accessEpoch: 4,
    keys: [],
    next: null,
    ...overrides,
  };
}

function ready(pages: readonly r<SelectionPage>[]): Selection {
  const read = readSelection(pages);
  if (read.kind !== "ready") throw new Error(`Selection is ${read.kind}`);
  return read.selection;
}

test("All Chats shows every chat on the phone, including chats listed later", () => {
  const all: Membership = { kind: "every" };
  expect(keys(visibleRows(rows(3), all))).toEqual(keys(rows(3)));
  expect(keys(visibleRows(rows(5), all))).toHaveLength(5);
  expect(emptyText({ kind: "all" }, all, 0)).toBe(
    "No chats on this phone yet.",
  );
});

test("Select All includes every chat now and every chat found later (C44)", () => {
  const selection = ready([page({ mode: "all", keys: [] })]);
  expect(isSelected(selection, chatKeyOf(0))).toBe(true);
  expect(isSelected(selection, chatKeyOf(999))).toBe(true);
  const membership = paidMembership({ kind: "ready", selection }, false);
  expect(membership).toEqual({ kind: "every" });
  // A chat that reaches the phone after Select All is in the group too.
  expect(keys(visibleRows(rows(6), membership))).toEqual(keys(rows(6)));
  expect(selectAll(selection)).toBeNull();
  expect(selectionSummary(selection)).toContain("including chats found later");
});

test("removing a chat after Select All asks to keep the others as a list (C55)", () => {
  const selection = ready([page({ mode: "all", accessEpoch: 9 })]);
  expect(toggleChat(selection, chatKeyOf(2))).toEqual({
    kind: "unassign",
    chatKey: chatKeyOf(2),
  });
  expect(selectionSummary(selection)).toContain(
    "Removing one chat switches to the chats chosen now, and new chats stop joining",
  );
  expect(stopFutureChats(selection)).toEqual({
    kind: "mode",
    mode: "explicit",
    expectedAccessEpoch: 9,
  });
});

test("an explicit selection holds only listed chats; new chats do not join", () => {
  const selection = ready([
    page({ keys: [chatKeyOf(0)], next: chatKeyOf(0) }),
    page({ keys: [chatKeyOf(2)] }),
  ]);
  expect(selection.complete).toBe(true);
  expect(isSelected(selection, chatKeyOf(2))).toBe(true);
  expect(isSelected(selection, chatKeyOf(5))).toBe(false);
  expect(toggleChat(selection, chatKeyOf(2))).toEqual({
    kind: "unassign",
    chatKey: chatKeyOf(2),
  });
  expect(toggleChat(selection, chatKeyOf(1))).toEqual({
    kind: "assign",
    chatKey: chatKeyOf(1),
  });
  expect(selectAll(selection)).toEqual({
    kind: "mode",
    mode: "all",
    expectedAccessEpoch: 4,
  });
  expect(stopFutureChats(selection)).toBeNull();
  const membership = paidMembership({ kind: "ready", selection }, false);
  expect(keys(visibleRows(rows(6), membership))).toEqual([
    chatKeyOf(0),
    chatKeyOf(2),
  ]);
  expect(selectionSummary(selection)).toBe(
    "Only the chosen chats are shared. New chats do not join.",
  );
});

test("a selection read in pages is ready only at one access epoch", () => {
  expect(readSelection(undefined)).toEqual({ kind: "loading" });
  expect(readSelection([])).toEqual({ kind: "loading" });
  const partial = ready([page({ keys: [chatKeyOf(0)], next: chatKeyOf(0) })]);
  expect(partial.complete).toBe(false);
  const membership = paidMembership(
    { kind: "ready", selection: partial },
    false,
  );
  expect(emptyText({ kind: "paid", groupId: "g" }, membership, 3)).toBe(
    "Checking this Space's chats…",
  );
  // A later page at another epoch, or a conflict, means it changed.
  expect(
    readSelection([page({ next: chatKeyOf(0) }), page({ accessEpoch: 5 })]),
  ).toEqual({ kind: "changed" });
  expect(
    readSelection([page({ next: chatKeyOf(0) }), { kind: "conflict" }]),
  ).toEqual({ kind: "changed" });
  expect(paidMembership({ kind: "changed" }, false)).toEqual({
    kind: "pending",
  });
  expect(readSelection([{ kind: "not_authorized" }])).toEqual({
    kind: "not_authorized",
  });
  expect(paidMembership({ kind: "not_authorized" }, false)).toEqual({
    kind: "unavailable",
    reason: "You no longer have access to this Space.",
  });
});

test("an unread view shows no chats rather than an empty group", () => {
  const list = rows(3);
  expect(visibleRows(list, { kind: "pending" })).toEqual([]);
  expect(
    emptyText({ kind: "paid", groupId: "g" }, { kind: "pending" }, 3),
  ).toBe("Checking this Space's chats…");
  const failed = paidMembership({ kind: "loading" }, true);
  expect(visibleRows(list, failed)).toEqual([]);
  expect(emptyText({ kind: "paid", groupId: "g" }, failed, 3)).toBe(
    "Could not read this Space's chats. Try again.",
  );
});

/** Chats 0..n-1, newest first, with these unread counts. */
function unreadRows(counts: readonly number[]): readonly r<ChatListRow>[] {
  return mergeChats([
    {
      connection: whatsapp,
      chats: counts.map((unreadCount: number, index: number) => ({
        ...chat("whatsapp", index, counts.length - index),
        unreadCount,
      })),
      more: false,
    },
  ]).rows;
}

test("a tab's badge is the unread messages in its chats: all of them, or those the paid group holds", () => {
  const list = unreadRows([2, 5, 0, 1]);
  expect(unreadIn(list, { kind: "every" })).toBe(8);
  const family = new Set([chatKeyOf(0), chatKeyOf(1)]);
  expect(unreadIn(list, { kind: "listed", keys: family, complete: true })).toBe(
    7,
  );
  // A group holding no loaded chat has nothing unread; it is not unknown.
  expect(
    unreadIn(list, { kind: "listed", keys: new Set(), complete: true }),
  ).toBe(0);
  // Select All counts every loaded chat, and chats loaded later join the count.
  const grown = unreadRows([2, 5, 0, 1, 3]);
  expect(unreadIn(grown, { kind: "every" })).toBe(11);
});

test("a group whose chats are not all known shows no count rather than one that grows", () => {
  const list = unreadRows([2, 5]);
  const half = new Set([chatKeyOf(0)]);
  expect(unreadIn(list, { kind: "listed", keys: half, complete: false })).toBe(
    null,
  );
  expect(unreadIn(list, { kind: "pending" })).toBeNull();
  expect(
    unreadIn(list, {
      kind: "unavailable",
      reason: "You no longer have access.",
    }),
  ).toBeNull();
  const selection = ready([page({ keys: [chatKeyOf(1)] })]);
  expect(
    unreadIn(list, paidMembership({ kind: "ready", selection }, false)),
  ).toBe(5);
});

test("only active and provisioning paid groups take a tab", () => {
  const group = (status: "provisioning" | "active" | "paused" | "expired") => ({
    groupId: "g",
    name: "Family",
    status,
    role: "owner" as const,
    accessEpoch: 1,
  });
  expect(isUsableGroup(group("active"))).toBe(true);
  expect(isUsableGroup(group("provisioning"))).toBe(true);
  expect(isUsableGroup(group("paused"))).toBe(false);
  expect(isUsableGroup(group("expired"))).toBe(false);
  expect(emptyText({ kind: "paid", groupId: "g" }, { kind: "every" }, 3)).toBe(
    "No chats on this phone are shared with this Space.",
  );
});
