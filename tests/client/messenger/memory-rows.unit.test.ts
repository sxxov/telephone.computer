import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  draw,
  env,
  everyNode,
  loadSource,
  nodes,
  pressable,
  pressedStyle,
  render,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
// After `ui.support`, before any component: the empty state of SwiftUI and the native controls.
import { onAndroid, onIos } from "./search-native.support";

// The shared memories of a Space (C17, C31): the chats members share, and one
// chat's memories with their history. They are built from the kit's rows and
// tokens, with the platform's loading and empty states, and write their dates
// on the phone's own calendar.

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/features/memories/components/MemoryList.tsx",
    import.meta.url,
  ),
);
await mock.module(
  realpathSync(Bun.resolveSync("@shopify/flash-list", anchor)),
  () => ({ FlashList: "FlashList" }),
);

const AssignmentList = await loadSource(
  "features/memories/components/AssignmentList.tsx",
  "AssignmentList",
);
const MemoryList = await loadSource(
  "features/memories/components/MemoryList.tsx",
  "MemoryList",
);
const MemoryRowView = await loadSource(
  "features/memories/components/MemoryRowView.tsx",
  "MemoryRowView",
);
const ListState = await loadSource(
  "features/memories/components/ListState.tsx",
  "ListState",
);

const NOW = Date.parse("2026-10-17T12:00:00Z");
const noop = () => undefined;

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

type ListProps = r<Record<string, unknown>>;
const FlashProps = (tree: unknown) =>
  (nodes(tree, "FlashList")[0] as Node).props;
const drawRow = (tree: unknown, item: unknown, index = 0) =>
  render(
    (FlashProps(tree).renderItem as (given: unknown) => unknown)({
      item,
      index,
    }),
  );

function browser(rows: readonly unknown[], over: ListProps = {}) {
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

const MEMBERS = new Map([["user-mei", "Mei"]]);
const ASSIGNMENTS = [
  {
    assignmentId: "a1",
    memberTenantId: "user-1",
    mode: "select_all",
    // 16:30 UTC: the 12th in Los Angeles, the 13th in Kuala Lumpur.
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

function assignments(over: ListProps = {}, listOver: ListProps = {}) {
  const opened: string[] = [];
  const { list, calls } = browser(ASSIGNMENTS, listOver);
  const tree = draw(AssignmentList, {
    assignments: list,
    names: MEMBERS,
    ownId: "user-1",
    header: null,
    now: NOW,
    onOpen: (assignment: r<{ assignmentId: string }>) =>
      opened.push(assignment.assignmentId),
    ...over,
  });
  return { tree, opened, calls };
}

test("the shared chats are rows with a name, the day they were shared on the phone's calendar, a chevron and the full touch target", () => {
  useThemeKind("ios");
  const { tree, opened } = assignments();
  const rows = ASSIGNMENTS.map((item, index) => drawRow(tree, item, index));
  expect(rows.map((row) => nodes(row, "Text").map(text))).toEqual([
    ["You: all chats", `Shared ${phoneDay(ASSIGNMENTS[0]!.assignedAt)}`],
    ["Mei: one chat", `Shared ${phoneDay(ASSIGNMENTS[1]!.assignedAt)}`],
    ["A member: one chat", `Shared ${phoneDay(ASSIGNMENTS[2]!.assignedAt)}`],
  ]);
  const [press] = nodes(rows[1], "Pressable");
  expect(styleOf(press!).minHeight).toBeGreaterThanOrEqual(44);
  expect(pressedStyle(press!).backgroundColor).toBe(env.theme.tokens.pressed);
  expect(symbols(rows[1], "forward")).toHaveLength(1);
  (press?.props.onPress as () => void)();
  expect(opened).toEqual(["a2"]);
  // No raw size or hex colour: the rows are the kit's, read from the theme.
  const everything = JSON.stringify(rows);
  expect(everything).not.toMatch(/#[0-9a-fA-F]{6}/u);
  expect(everything).not.toContain("toISOString");
  expect(everything).not.toContain("2026-10-12");
});

test("a day is the phone's day: the same sharing is the 12th in Los Angeles and the 13th in Kuala Lumpur", () => {
  useThemeKind("ios");
  const { tree } = assignments();
  const shown = () =>
    nodes(drawRow(tree, ASSIGNMENTS[0], 0), "Text").map(text)[1];
  const losAngeles = inZone("America/Los_Angeles", shown);
  const kualaLumpur = inZone("Asia/Kuala_Lumpur", shown);
  expect(losAngeles).not.toBe(kualaLumpur);
  expect(
    inZone("America/Los_Angeles", () => phoneDay(ASSIGNMENTS[0]!.assignedAt)),
  ).toBe(losAngeles!.replace("Shared ", ""));
  expect(kualaLumpur).toBe(
    `Shared ${inZone("Asia/Kuala_Lumpur", () => phoneDay(ASSIGNMENTS[0]!.assignedAt))}`,
  );
});

const memoryRow = (over: ListProps = {}) => ({
  id: "m2",
  text: "Dinner at 7",
  sourceStartAt: "2026-10-01T09:00:00Z",
  sourceEndAt: "2026-10-01T09:30:00Z",
  status: "active",
  supersededBy: [],
  reasons: [],
  replacements: [],
  ...over,
});

function row(over: ListProps = {}) {
  const shown: string[] = [];
  const tree = draw(MemoryRowView, {
    memory: memoryRow(over),
    now: NOW,
    onShow: (id: string) => shown.push(id),
  });
  return { tree, shown };
}

test("a superseded memory is struck through and quiet, and each replacement is a full-height link with the system highlight", () => {
  useThemeKind("ios");
  const { tree, shown } = row({
    status: "superseded",
    supersededBy: ["m3", "m4"],
    replacements: [
      { id: "m3", text: "Dinner at 8" },
      { id: "m4", text: null },
    ],
  });
  const body = nodes(tree, "Text").find((node) => text(node) === "Dinner at 7");
  expect(styleOf(body!)).toMatchObject({
    textDecorationLine: "line-through",
    color: env.theme.tokens.mutedForeground,
  });
  const links = nodes(tree, "Pressable");
  expect(links.map((link) => link.props.accessibilityLabel)).toEqual([
    "Replaced by: Dinner at 8",
    "Replaced by: a memory further down the list",
  ]);
  for (const link of links) {
    expect(styleOf(link).minHeight).toBeGreaterThanOrEqual(44);
    expect(pressedStyle(link).backgroundColor).toBe(env.theme.tokens.pressed);
  }
  (links[0]?.props.onPress as () => void)();
  (links[1]?.props.onPress as () => void)();
  expect(shown).toEqual(["m3", "m4"]);
  expect(symbols(tree, "replacedBy")).toHaveLength(2);
  // A replacement with no memory named says that a newer one exists, with nothing to open.
  const unnamed = row({ status: "superseded", supersededBy: [] });
  expect(nodes(unnamed.tree, "Text").map(text)).toContain(
    "Replaced by a newer memory.",
  );
  expect(nodes(unnamed.tree, "Pressable")).toHaveLength(0);
});

test("on Android the replacement link has the 48 dp target and a ripple", () => {
  useThemeKind("android");
  const { tree } = row({
    status: "superseded",
    supersededBy: ["m3"],
    replacements: [{ id: "m3", text: "Dinner at 8" }],
  });
  const [link] = nodes(tree, "Pressable");
  expect(styleOf(link!).minHeight).toBeGreaterThanOrEqual(48);
  expect(link?.props.android_ripple).toMatchObject({
    color: env.theme.tokens.pressed,
  });
});

test("an invalidated memory is quiet and says why in the error colour, an active one is plain", () => {
  useThemeKind("ios");
  const gone = row({ status: "invalidated", reasons: ["source_deleted"] });
  const why = nodes(gone.tree, "Text").find((node) =>
    text(node).startsWith("No longer used"),
  );
  expect(text(why)).toBe("No longer used: a message it cites was deleted.");
  expect(styleOf(why!).color).toBe(env.theme.tokens.failure);
  const body = nodes(gone.tree, "Text").find(
    (node) => text(node) === "Dinner at 7",
  );
  expect(styleOf(body!).textDecorationLine).toBeUndefined();
  expect(styleOf(body!).color).toBe(env.theme.tokens.mutedForeground);
  const plain = row();
  expect(nodes(plain.tree, "Pressable")).toHaveLength(0);
  expect(
    styleOf(
      nodes(plain.tree, "Text").find((node) => text(node) === "Dinner at 7")!,
    ).color,
  ).toBe(env.theme.tokens.foreground);
});

test("a memory's dates are days on the phone's calendar: two instants either side of the server's midnight are one day or two by where the phone is", () => {
  useThemeKind("ios");
  // 15:30 to 16:30 UTC crosses midnight in Kuala Lumpur (23:30 the 12th to 00:30 the 13th) and not in Los Angeles.
  const crossing = {
    sourceStartAt: "2026-10-12T15:30:00Z",
    sourceEndAt: "2026-10-12T16:30:00Z",
  };
  const dates = () =>
    nodes(row(crossing).tree, "Text")
      .map(text)
      .filter((line) => line !== "Dinner at 7");
  const losAngeles = inZone("America/Los_Angeles", dates);
  expect(losAngeles).toEqual([
    inZone("America/Los_Angeles", () => phoneDay("2026-10-12T15:30:00Z")),
  ]);
  const kualaLumpur = inZone("Asia/Kuala_Lumpur", dates);
  expect(kualaLumpur).toEqual([
    inZone(
      "Asia/Kuala_Lumpur",
      () =>
        `${phoneDay("2026-10-12T15:30:00Z")} to ${phoneDay("2026-10-12T16:30:00Z")}`,
    ),
  ]);
});

test("the memories are a virtualized list of cards that reads on at its end, under the native bar", () => {
  useThemeKind("ios");
  const rows = [memoryRow(), memoryRow({ id: "m3", text: "Lunch at 1" })];
  const { list, calls } = browser(rows, { hasMore: true });
  const tree = draw(MemoryList, {
    memories: list,
    empty: "No memories from this chat yet.",
    header: null,
    now: NOW,
  });
  expect(FlashProps(tree)).toMatchObject({
    data: rows,
    contentInsetAdjustmentBehavior: "automatic",
  });
  (FlashProps(tree).onEndReached as () => void)();
  expect(calls).toEqual(["more"]);
  const card = drawRow(tree, rows[1], 1);
  expect(nodes(card, "Text").map(text)).toContain("Lunch at 1");
  const shut = draw(MemoryList, {
    memories: browser(rows).list,
    empty: "",
    header: null,
    now: NOW,
  });
  expect(FlashProps(shut).onEndReached).toBeUndefined();
});

test("a replacement not read yet reads the next page; one that is loaded is scrolled to", () => {
  useThemeKind("ios");
  const rows = [
    memoryRow({
      status: "superseded",
      supersededBy: ["m3", "m9"],
      replacements: [
        { id: "m3", text: "Lunch at 1" },
        { id: "m9", text: null },
      ],
    }),
    memoryRow({ id: "m3", text: "Lunch at 1" }),
  ];
  const { list, calls } = browser(rows);
  const tree = draw(MemoryList, {
    memories: list,
    empty: "",
    header: null,
    now: NOW,
  });
  const scrolled: unknown[] = [];
  (FlashProps(tree).ref as { current: unknown }).current = {
    scrollToIndex: (target: unknown) => scrolled.push(target),
  };
  const links = nodes(drawRow(tree, rows[0], 0), "Pressable");
  (links[0]?.props.onPress as () => void)();
  expect(scrolled).toEqual([{ index: 1, animated: true }]);
  (links[1]?.props.onPress as () => void)();
  expect(calls).toEqual(["more"]);
});

const empty = (
  tree: unknown,
): { empty: unknown; footer: unknown; header: unknown } => ({
  empty: render(FlashProps(tree).ListEmptyComponent),
  footer: render(FlashProps(tree).ListFooterComponent),
  header: render(FlashProps(tree).ListHeaderComponent),
});

test("a list waiting for its first page, or reading more, draws the system's activity indicator with its words", () => {
  useThemeKind("ios");
  const loading = draw(MemoryList, {
    memories: browser([], { list: { kind: "loading" } }).list,
    empty: "No memories from this chat yet.",
    header: null,
    now: NOW,
  });
  const waiting = nodes(empty(loading).empty, "View").find(
    (node) => node.props.accessibilityRole === "progressbar",
  );
  expect(waiting?.props.accessibilityLabel).toBe("Reading memories…");
  const changed = draw(MemoryList, {
    memories: browser([], { list: { kind: "changed" } }).list,
    empty: "",
    header: null,
    now: NOW,
  });
  expect(
    nodes(empty(changed).empty, "View").some(
      (node) =>
        node.props.accessibilityLabel === "Access changed. Reading again…",
    ),
  ).toBe(true);
  const more = draw(MemoryList, {
    memories: browser([memoryRow()], { loadingMore: true }).list,
    empty: "",
    header: null,
    now: NOW,
  });
  expect(
    nodes(empty(more).footer, "View").some(
      (node) => node.props.accessibilityLabel === "Reading older memories…",
    ),
  ).toBe(true);
});

test("an empty list is the system's empty state, and a failed read offers Try again", () => {
  useThemeKind("ios");
  const none = draw(MemoryList, {
    memories: browser([]).list,
    empty: "No memories from this chat yet.",
    header: null,
    now: NOW,
  });
  const [state] = nodes(empty(none).empty, "ContentUnavailableView");
  expect(state?.props.title).toBe("No memories from this chat yet.");
  expect(nodes(empty(none).empty, "Pressable")).toHaveLength(0);
  const failed = browser([], { failed: true });
  const broken = draw(MemoryList, {
    memories: failed.list,
    empty: "",
    header: null,
    now: NOW,
  });
  expect(
    nodes(empty(broken).empty, "ContentUnavailableView")[0]?.props.title,
  ).toBe("Memories could not be read.");
  (pressable(empty(broken).empty, "Try again").props.onPress as () => void)();
  expect(failed.calls).toEqual(["retry"]);
  const gone = draw(MemoryList, {
    memories: browser([], {
      list: { kind: "unavailable", text: "This chat is no longer shared." },
    }).list,
    empty: "",
    header: null,
    now: NOW,
  });
  expect(
    nodes(empty(gone).empty, "ContentUnavailableView")[0]?.props.title,
  ).toBe("This chat is no longer shared.");
});

test("the shared chats list reads its own states the same way, and keeps its header above the rows", () => {
  useThemeKind("ios");
  const header = { type: "View", props: { testID: "intro" } };
  const { tree, calls } = assignments(
    { header },
    { list: { kind: "loading" }, loadingMore: true, hasMore: true },
  );
  const states = empty(tree);
  expect(
    nodes(states.empty, "View").some(
      (node) => node.props.accessibilityLabel === "Reading shared chats…",
    ),
  ).toBe(true);
  expect(
    nodes(states.footer, "View").some(
      (node) => node.props.accessibilityLabel === "Reading more shared chats…",
    ),
  ).toBe(true);
  // The header sits above the rows with the list's own side padding.
  expect(
    nodes(states.header, "View").some((node) => node.props.testID === "intro"),
  ).toBe(true);
  (FlashProps(tree).onEndReached as () => void)();
  expect(calls).toEqual(["more"]);
  const none = assignments({}, { list: { kind: "ready", rows: [] } });
  expect(
    nodes(empty(none.tree).empty, "ContentUnavailableView")[0]?.props.title,
  ).toBe("No member shares a chat with this group yet.");
});

test("memories and shared chats are the plain list the chat list is: no card around a row, a divider under it on iOS, and space between rows on Android", () => {
  const fills = (tree: unknown) =>
    everyNode(tree).filter(
      (node) =>
        styleOf(node).backgroundColor === env.theme.tokens.card ||
        styleOf(node).borderRadius !== undefined,
    );
  const dividers = (tree: unknown) =>
    nodes(tree, "View").filter(
      (node) =>
        styleOf(node).height === 1 && styleOf(node).position === "absolute",
    );
  const rows = [memoryRow(), memoryRow({ id: "m3", text: "Lunch at 1" })];
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const ios = kind === "ios";
    const memories = draw(MemoryList, {
      memories: browser(rows).list,
      empty: "",
      header: null,
      now: NOW,
    });
    expect(fills(drawRow(memories, rows[0], 0))).toEqual([]);
    expect(dividers(drawRow(memories, rows[0], 0))).toHaveLength(ios ? 1 : 0);
    const shared = assignments().tree;
    expect(fills(drawRow(shared, ASSIGNMENTS[0], 0))).toEqual([]);
    // The last row of the shared chats has no divider under it; the others do.
    expect(dividers(drawRow(shared, ASSIGNMENTS[0], 0))).toHaveLength(
      ios ? 1 : 0,
    );
    expect(dividers(drawRow(shared, ASSIGNMENTS[2], 2))).toHaveLength(0);
    for (const tree of [memories, shared])
      expect(FlashProps(tree).ItemSeparatorComponent === undefined).toBe(ios);
  }
});

test("on Android an empty list is a glyph and its words on the page, since Material has no empty-state component", () => {
  useThemeKind("android");
  onAndroid();
  const tree = draw(ListState, { state: "empty", text: "No memories yet." });
  expect(nodes(tree, "ContentUnavailableView")).toHaveLength(0);
  expect(symbols(tree, "memory")).toHaveLength(1);
  expect(nodes(tree, "Text").map(text)).toEqual(["No memories yet."]);
  const failed = draw(ListState, {
    state: "failed",
    text: "Could not read.",
    onRetry: noop,
  });
  expect(pressable(failed, "Try again")).toBeDefined();
  onIos();
});
