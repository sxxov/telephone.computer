import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import { canonicalChatKey } from "@common/contracts/source";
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
  localMembership,
  paidMembership,
  visibleRows,
  viewName,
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
  expect(viewName({ kind: "all" }, null, [])).toBe("All Chats");
  expect(emptyText({ kind: "all" }, all, 0)).toBe(
    "No chats on this phone yet.",
  );
});

test("a local filter shows only the chats it lists, by canonical key (C29)", () => {
  const list = rows(4);
  const picked = new Set([
    canonicalChatKey(list[1]!.chat),
    canonicalChatKey(list[3]!.chat),
  ]);
  const membership = localMembership(picked, false);
  expect(keys(visibleRows(list, membership))).toEqual([
    list[1]!.chatKey,
    list[3]!.chatKey,
  ]);
  // A chat key alone is not a local filter's key.
  expect(
    visibleRows(list, localMembership(new Set([list[1]!.chatKey]), false)),
  ).toEqual([]);
  expect(localMembership(undefined, false)).toEqual({ kind: "pending" });
  expect(localMembership(picked, true).kind).toBe("unavailable");
  expect(
    emptyText(
      { kind: "local", filterId: "f" },
      localMembership(new Set(), false),
      4,
    ),
  ).toBe("No chats are in this filter yet. Edit it to add chats.");
  expect(
    viewName(
      { kind: "local", filterId: "f" },
      [{ id: "f", name: "Family" }],
      [],
    ),
  ).toBe("Family");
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
    "Checking this group's chats…",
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
    reason: "You no longer have access to this group.",
  });
});

test("an unread view shows no chats rather than an empty group", () => {
  const list = rows(3);
  expect(visibleRows(list, { kind: "pending" })).toEqual([]);
  expect(
    emptyText({ kind: "paid", groupId: "g" }, { kind: "pending" }, 3),
  ).toBe("Checking this group's chats…");
  const failed = paidMembership({ kind: "loading" }, true);
  expect(visibleRows(list, failed)).toEqual([]);
  expect(emptyText({ kind: "paid", groupId: "g" }, failed, 3)).toBe(
    "Could not read this group's chats. Try again.",
  );
  expect(
    viewName({ kind: "paid", groupId: "g" }, null, [
      { groupId: "g", name: "Team" },
    ]),
  ).toBe("Team");
  expect(viewName({ kind: "paid", groupId: "gone" }, null, [])).toBe(
    "Paid group",
  );
});
