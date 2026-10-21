import { expect, test } from "bun:test";
import {
  assignmentItems,
  historyItems,
  listPlace,
  memoryKey,
  MEMORY_WORDS,
} from "../../../packages/client/messenger/src/features/memories/browse";
import type { MemoryRow } from "../../../packages/client/messenger/src/features/memories/history";
import type { SharedAssignment } from "../../../packages/client/messenger/src/features/memories/requests";
import {
  draw,
  env,
  everyNode,
  loadSource,
  mount,
  nodes,
  pressable,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
import "./ui-list.support";

// A paid group's shared memories (C17, C31) on the kit (UL-22): the shared
// chats and one chat's memory history as `ListScreen`s of the kit's rows,
// what each row says and does, and the list's states. The kit's tests pin how
// the parts look.

const SharedChatsList = await loadSource(
  "features/memories/components/BrowserLists.tsx",
  "SharedChatsList",
);
const MemoryHistoryList = await loadSource(
  "features/memories/components/BrowserLists.tsx",
  "MemoryHistoryList",
);

const NOW = Date.parse("2026-10-17T12:00:00Z");

/** Runs `run` with the phone in another time zone, as moving or travelling does. */
function inZone<T>(zone: string, run: () => T): T {
  const previous = process.env.TZ;
  process.env.TZ = zone;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
}

/** The day as the phone writes it in the zone it is in now. */
const phoneDay = (instant: string | number) =>
  new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(
    new Date(instant),
  );

const ASSIGNMENTS: readonly SharedAssignment[] = [
  {
    assignmentId: "a1",
    memberTenantId: "user-1",
    mode: "select_all",
    assignedAt: Date.UTC(2026, 9, 12, 16, 30),
  },
  {
    assignmentId: "a2",
    memberTenantId: "user-mei",
    mode: "chat",
    assignedAt: Date.UTC(2026, 9, 12, 16, 30),
  },
  {
    assignmentId: "a3",
    memberTenantId: "user-gone",
    mode: "chat",
    assignedAt: Date.UTC(2026, 9, 1, 3, 0),
  },
];
const MEMBERS = new Map([["user-mei", "Mei"]]);

function memory(over: r<Partial<MemoryRow>> = {}): MemoryRow {
  return {
    id: "m2",
    text: "Dinner at 7",
    sourceStartAt: "2026-10-01T09:00:00Z",
    sourceEndAt: "2026-10-01T09:30:00Z",
    status: "active",
    supersededBy: [],
    reasons: [],
    citations: [],
    replacements: [],
    ...over,
  };
}

/** A browser list's read, with what was asked of it in `calls`. */
function browser(
  rows: readonly unknown[],
  over: r<Record<string, unknown>> = {},
) {
  const calls: string[] = [];
  return {
    calls,
    list: {
      list: { kind: "ready", rows },
      failed: false,
      hasMore: false,
      loadingMore: false,
      loadMore: () => calls.push("more"),
      retry: () => calls.push("retry"),
      ...over,
    },
  };
}

const words = (tree: unknown) => everyNode(tree).map(text);
const press = (node: r<Node>) => (node.props.onPress as () => void)();

test("the shared chats say whose they are and the day they were shared; a member's chats are never named", () => {
  const items = assignmentItems(ASSIGNMENTS, MEMBERS, "user-1", NOW);
  expect(items.map((item) => [item.title, item.subtitle])).toEqual([
    ["You: all chats", `Shared ${phoneDay(ASSIGNMENTS[0]!.assignedAt)}`],
    ["Mei: one chat", `Shared ${phoneDay(ASSIGNMENTS[1]!.assignedAt)}`],
    ["A member: one chat", `Shared ${phoneDay(ASSIGNMENTS[2]!.assignedAt)}`],
  ]);
  expect(items.map((item) => item.segment)).toEqual([
    { index: 0, count: 3 },
    { index: 1, count: 3 },
    { index: 2, count: 3 },
  ]);
});

test("a day is the phone's day: the same sharing is the 12th in Los Angeles and the 13th in Kuala Lumpur", () => {
  const shown = () =>
    assignmentItems(ASSIGNMENTS, MEMBERS, "user-1", NOW)[0]!.subtitle;
  const losAngeles = inZone("America/Los_Angeles", shown);
  const kualaLumpur = inZone("Asia/Kuala_Lumpur", shown);
  expect(losAngeles).not.toBe(kualaLumpur);
  expect(kualaLumpur).toBe(
    `Shared ${inZone("Asia/Kuala_Lumpur", () => phoneDay(ASSIGNMENTS[0]!.assignedAt))}`,
  );
});

test("the shared chats are a list screen of rows with a chevron that open the chat's memories, under the explanation", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const opened: string[] = [];
    const { list } = browser(ASSIGNMENTS);
    const tree = draw(SharedChatsList, {
      list,
      items: assignmentItems(ASSIGNMENTS, MEMBERS, "user-1", NOW),
      place: listPlace(list as never, MEMORY_WORDS),
      onOpen: (item: r<{ key: string }>) => opened.push(item.key),
    });
    expect(words(tree)).toContain("Mei: one chat");
    expect(
      words(tree).some((line) => line.startsWith("Memories members share")),
    ).toBe(true);
    expect(symbols(tree, "forward").length).toBeGreaterThan(0);
    press(
      pressable(
        tree,
        `Mei: one chat, Shared ${phoneDay(ASSIGNMENTS[1]!.assignedAt)}`,
      ),
    );
    expect(opened).toEqual(["a2"]);
  }
});

test("a superseded memory is struck through and quiet, says it was replaced, and links to each memory that replaced it", () => {
  const items = historyItems(
    [
      memory({
        id: "m1",
        status: "superseded",
        supersededBy: ["m3", "m4"],
        replacements: [
          { id: "m3", text: "Dinner at 8" },
          { id: "m4", text: null },
        ],
      }),
      memory({ id: "m3", text: "Dinner at 8" }),
    ],
    NOW,
  );
  expect(items.map((item) => item.kind)).toEqual([
    "memory",
    "replacement",
    "replacement",
    "memory",
  ]);
  expect(items[0]).toMatchObject({
    key: memoryKey("m1"),
    replacedBy: "Replaced by the memories below.",
  });
  expect(items.slice(1, 3)).toMatchObject([
    { id: "m3", title: "Replaced by: Dinner at 8" },
    { id: "m4", title: "Replaced by: a memory further down the list" },
  ]);
  expect(items.map((item) => item.segment.index)).toEqual([0, 1, 2, 3]);
  const lone = historyItems(
    [memory({ status: "superseded", supersededBy: ["x"] })],
    NOW,
  );
  expect(lone).toMatchObject([{ replacedBy: "Replaced by a newer memory." }]);
});

test("an invalidated memory is quiet and says why in the destructive tone; an active one is plain", () => {
  useThemeKind("ios");
  const { list } = browser([
    memory({
      id: "m5",
      status: "invalidated",
      reasons: ["source_deleted", "user_deleted"],
    }),
    memory({ id: "m6", text: "Lunch on Sunday" }),
  ]);
  const tree = draw(MemoryHistoryList, {
    memories: list,
    now: NOW,
    place: listPlace(list as never, MEMORY_WORDS),
  });
  const why = nodes(tree, "Text").find(
    (node) =>
      text(node) ===
      "No longer used: a message it cites was deleted, and you deleted it.",
  );
  expect(styleOf(why!).color).toBe(env.theme.color.status.destructive);
  const quiet = nodes(tree, "Text").find(
    (node) => text(node) === "Dinner at 7",
  );
  expect(styleOf(quiet!).color).toBe(env.theme.color.text.secondary);
  const plain = nodes(tree, "Text").find(
    (node) => text(node) === "Lunch on Sunday",
  );
  expect(styleOf(plain!).color).toBe(env.theme.color.text.primary);
});

test("a memory's dates are days on the phone's calendar: two instants either side of the server's midnight are one day or two by where the phone is", () => {
  // 15:30 to 16:30 UTC crosses midnight in Kuala Lumpur (23:30 the 12th to 00:30 the 13th) and not in Los Angeles.
  const crossing = memory({
    sourceStartAt: "2026-10-12T15:30:00Z",
    sourceEndAt: "2026-10-12T16:30:00Z",
  });
  const date = () => {
    const [item] = historyItems([crossing], NOW);
    return item?.kind === "memory" ? item.date : "";
  };
  expect(inZone("America/Los_Angeles", date)).toBe(
    inZone("America/Los_Angeles", () => phoneDay("2026-10-12T15:30:00Z")),
  );
  expect(inZone("Asia/Kuala_Lumpur", date)).toBe(
    inZone(
      "Asia/Kuala_Lumpur",
      () =>
        `${phoneDay("2026-10-12T15:30:00Z")} to ${phoneDay("2026-10-12T16:30:00Z")}`,
    ),
  );
});

test("a replacement not read yet reads the next page; one that is read is brought into view", () => {
  useThemeKind("ios");
  const { list, calls } = browser(
    [
      memory({
        id: "m1",
        status: "superseded",
        supersededBy: ["m3", "m9"],
        replacements: [
          { id: "m3", text: "Dinner at 8" },
          { id: "m9", text: null },
        ],
      }),
      memory({ id: "m3", text: "Dinner at 8" }),
    ],
    { hasMore: true },
  );
  const shown = mount(MemoryHistoryList, {
    memories: list,
    now: NOW,
    place: listPlace(list as never, MEMORY_WORDS),
  });
  const scrolled: number[] = [];
  const [flash] = nodes(shown.tree, "FlashList");
  (flash!.props.ref as { current: unknown }).current = {
    scrollToIndex: (at: r<{ index: number }>) => scrolled.push(at.index),
    scrollToOffset: () => undefined,
  };
  press(pressable(shown.tree, "Replaced by: a memory further down the list"));
  expect(calls).toEqual(["more"]);
  press(pressable(shown.tree, "Replaced by: Dinner at 8"));
  shown.flush();
  expect(scrolled).toEqual([3]);
  // The list reads on at its end while it has more.
  (flash!.props.onEndReached as () => void)();
  expect(calls).toEqual(["more", "more"]);
});

test("a list waiting for its first page, or reading more, shows the spinner with its words; an empty list says why; a failed read offers Try again", () => {
  useThemeKind("ios");
  const states = (over: r<Record<string, unknown>>) => {
    const { list, calls } = browser([], over);
    const tree = draw(MemoryHistoryList, {
      memories: list,
      now: NOW,
      place: listPlace(list as never, MEMORY_WORDS),
    });
    return { tree, calls };
  };
  expect(words(states({ list: { kind: "loading" } }).tree)).toContain(
    MEMORY_WORDS.reading,
  );
  expect(words(states({ list: { kind: "changed" } }).tree)).toContain(
    "Access changed. Reading again…",
  );
  expect(words(states({}).tree)).toContain("No memories from this chat yet.");
  expect(
    words(
      states({
        list: {
          kind: "unavailable",
          text: "This chat is no longer shared with the group.",
        },
      }).tree,
    ),
  ).toContain("This chat is no longer shared with the group.");
  const failed = states({ failed: true });
  expect(words(failed.tree)).toContain("Memories could not be read.");
  const retry = everyNode(failed.tree).find(
    (node) =>
      typeof node.props.onPress === "function" && text(node) === "Try again",
  );
  press(retry!);
  expect(failed.calls).toEqual(["retry"]);
  const more = browser([memory()], { loadingMore: true });
  const reading = draw(MemoryHistoryList, {
    memories: more.list,
    now: NOW,
    place: listPlace(more.list as never, MEMORY_WORDS),
  });
  expect(
    words(reading).some((line) => line.startsWith("Reading older memories")),
  ).toBe(true);
});
