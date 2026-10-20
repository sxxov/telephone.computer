import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { MemoryResult } from "../../../packages/client/messenger/src/features/memories/results";
import type { SearchItem } from "../../../packages/client/messenger/src/features/search/items";
import type { SearchRow } from "../../../packages/client/messenger/src/features/search/merge";
import {
  decorations,
  draw,
  everyNode,
  load,
  nodes,
  symbols,
  pressable,
  pressedStyle,
  render,
  styleOf,
  text,
  env,
  createElement,
  useThemeKind,
  type Node,
  logos,
} from "./ui.support";
import { chat, chatKeyOf, message } from "./read-model.support";

// FlashList does not load outside the app; it is a host element whose
// renderItem the test calls, as the list would for each row.
const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/features/search/components/SearchList.tsx",
    import.meta.url,
  ),
);
await mock.module(
  realpathSync(Bun.resolveSync("@shopify/flash-list", anchor)),
  () => ({ FlashList: "FlashList" }),
);

const feature = (path: string) => `../features/${path}`;
const MemoryResultRow = await load(
  feature("memories/components/MemoryResultRow.tsx"),
  "MemoryResultRow",
);
const MessageResultRow = await load(
  feature("search/components/MessageResultRow.tsx"),
  "MessageResultRow",
);
const SearchList = await load(
  feature("search/components/SearchList.tsx"),
  "SearchList",
);

const NOW = Date.parse("2026-10-17T12:00:00");
// Dates are written as the phone writes them (its own locale and calendar), so the expected day is too.
const DAY = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
}).format(new Date("2026-10-12T09:00:00"));
// The time of the message result, on the phone's own clock.
const CLOCK = new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(
  new Date("2026-10-17T09:12:00"),
);
const noop = () => undefined;

function memory(over: r<Partial<MemoryResult>> = {}): MemoryResult {
  return {
    id: "m1",
    text: "Ah Ma's clinic check-up is every second Saturday",
    owner: { kind: "own" },
    chat: { chatKey: chatKeyOf(1), network: "whatsapp", title: "Tan family" },
    at: "2026-10-12T09:00:00",
    spaceName: "Family",
    citations: [
      { sourceMessageId: "a", sentAt: "2026-10-12T09:03:00" },
      { sourceMessageId: "b", sentAt: "2026-09-28T06:20:00" },
    ],
    replacedBy: null,
    ...over,
  };
}

function row(over: r<Partial<MemoryResult>> = {}) {
  const opened: r<MemoryResult>[] = [];
  const tree = draw(MemoryResultRow, {
    memory: memory(over),
    now: NOW,
    onOpenSources: (opening: r<MemoryResult>) => opened.push(opening),
  });
  return { tree, opened };
}

test("a memory row shows its text, owner, the chat and date it came from, its Space and how many sources it cites", () => {
  useThemeKind("ios-glass");
  const { tree, opened } = row();
  const strings = nodes(tree, "Text").map(text);
  expect(strings).toEqual([
    "Ah Ma's clinic check-up is every second Saturday",
    "Yours",
    `Tan family · ${DAY}`,
    "Family Space",
    "2 sources",
  ]);
  const chips = nodes(tree, "View").filter(
    (node) => node.props.accessibilityRole === "text",
  );
  expect(chips.map((node) => styleOf(node).backgroundColor)).toEqual([
    env.theme.tokens.accent,
    env.theme.tokens.muted,
  ]);
  expect(symbols(tree, "space")).toHaveLength(1);
  expect(logos(tree)).toEqual(["whatsapp"]);
  const press = pressable(
    tree,
    `Ah Ma's clinic check-up is every second Saturday. Yours. Tan family, ${DAY}. Family Space. 2 sources`,
  );
  expect(press.props.accessibilityHint).toBe(
    "Shows the messages it comes from",
  );
  (press.props.onPress as () => void)();
  expect(opened.map((entry: r<MemoryResult>) => entry.id)).toEqual(["m1"]);
  expect(decorations(tree)).toEqual([]);
});

test("on Android a memory's source count is M3's trailing text, bodyMedium in onSurfaceVariant, with its chevron in the same grey (9b72fd09, 1a845b29)", () => {
  useThemeKind("android");
  const { tree } = row();
  const count = nodes(tree, "Text").find((node) => text(node) === "2 sources");
  expect(styleOf(count!)).toMatchObject({
    fontSize: 14,
    fontWeight: "400",
    color: env.theme.tokens.mutedForeground,
  });
  // iOS shows the count as secondary text too (DR-15, 1a845b29).
  useThemeKind("ios-glass");
  const ios = nodes(row().tree, "Text").find(
    (node) => text(node) === "2 sources",
  );
  expect(styleOf(ios!).color).toBe(env.theme.tokens.mutedForeground);
});

test("a replaced memory is struck through in the secondary colour, with what replaced it", () => {
  useThemeKind("ios-glass");
  const { tree } = row({
    text: "Lunch is at Mum's",
    replacedBy: { text: "Lunch moved to Auntie Grace's" },
  });
  const [body, replaced] = nodes(tree, "Text");
  expect(styleOf(body!)).toMatchObject({
    textDecorationLine: "line-through",
    color: env.theme.tokens.mutedForeground,
  });
  expect(text(replaced)).toBe("Replaced by “Lunch moved to Auntie Grace's”");
  expect(symbols(tree, "replacedBy")).toHaveLength(1);
  const later = row({ replacedBy: { text: null } });
  expect(nodes(later.tree, "Text").map(text)).toContain(
    "Replaced by a newer memory",
  );
  expect(symbols(row().tree, "replacedBy")).toHaveLength(0);
});

test("another member's memory carries a quiet owner chip, and a chat in no Space shows no Space", () => {
  useThemeKind("ios-glass");
  const { tree } = row({
    owner: { kind: "shared", name: "Mei", tenantId: "user-mei" },
    spaceName: null,
  });
  const strings = nodes(tree, "Text").map(text);
  expect(strings).toContain("Shared by Mei");
  expect(strings.some((entry) => entry.endsWith("Space"))).toBe(false);
  const [owner] = nodes(tree, "View").filter(
    (node) => node.props.accessibilityRole === "text",
  );
  expect(styleOf(owner!).backgroundColor).toBe(env.theme.tokens.muted);
  expect(symbols(tree, "space")).toHaveLength(0);
  const unnamed = row({
    chat: { chatKey: chatKeyOf(1), network: null, title: "Tan family" },
  });
  expect(nodes(unnamed.tree, "Text").map(text)).toContain(
    `Tan family · ${DAY}`,
  );
});

function searchRow(over: r<Record<string, unknown>> = {}): SearchRow {
  const summary = chat("whatsapp", 1, null);
  return {
    key: "whatsapp:1:9",
    network: "whatsapp",
    match: {
      chatKey: summary.chatKey,
      accountId: summary.accountId,
      conversationId: summary.conversationId,
      title: "Tan family",
      event: message(9, {
        text: "Can someone pick up Ah Ma from the clinic at 11?",
        sentAt: "2026-10-17T09:12:00",
        ...over,
      }),
    },
  };
}

test("a message result shows the chat, when it was sent, the snippet with the searched word in bold, and opens the chat", () => {
  useThemeKind("ios-glass");
  const opened: r<SearchRow>[] = [];
  const tree = draw(MessageResultRow, {
    row: searchRow(),
    query: "clinic",
    now: NOW,
    onOpen: (found: r<SearchRow>) => opened.push(found),
  });
  const texts = nodes(tree, "Text");
  expect(texts.map(text)).toContain("Tan family");
  expect(texts.map(text)).toContain(CLOCK);
  const bold = texts.filter(
    (node) => styleOf(node).fontWeight === "600" && text(node) === "clinic",
  );
  expect(bold).toHaveLength(1);
  const press = pressable(
    tree,
    `Tan family, WhatsApp, ${CLOCK}. Can someone pick up Ah Ma from the clinic at 11?`,
  );
  expect(press.props.accessibilityHint).toBe("Opens the chat");
  (press.props.onPress as () => void)();
  expect(opened).toHaveLength(1);
  expect(logos(tree)).toEqual(["whatsapp"]);
  // A removed message shows what the phone shows for it, never a blank.
  const removed = draw(MessageResultRow, {
    row: searchRow({ removed: true, text: "" }),
    query: "clinic",
    now: NOW,
    onOpen: noop,
  });
  expect(nodes(removed, "Text").map(text)).toContain("Message removed");
});

function list(items: readonly SearchItem[]) {
  const calls: string[] = [];
  const element = draw(SearchList, {
    items,
    header: createElement("View", { testID: "controls" }),
    query: "clinic",
    now: NOW,
    bottomInset: 34,
    onRestore: (value: string) => calls.push(`restore ${value}`),
    onShowAllRecents: () => calls.push("all recents"),
    onOpenMessage: () => calls.push("message"),
    onOpenSources: (opened: r<MemoryResult>) =>
      calls.push(`sources ${opened.id}`),
    onViewAll: (section: string) => calls.push(`view ${section}`),
    onNote: (action: string) => calls.push(`note ${action}`),
    onEndReached: () => calls.push("end"),
  }) as Node;
  const props = element.props as {
    data: readonly SearchItem[];
    keyExtractor: (item: r<SearchItem>) => string;
    getItemType: (item: r<SearchItem>) => string;
    renderItem: (info: r<{ item: SearchItem; index: number }>) => unknown;
    contentContainerStyle: r<Record<string, number>>;
    onEndReached: () => void;
  };
  const draws = (item: r<SearchItem>, index = 1) =>
    render(props.renderItem({ item, index }));
  return { element, props, calls, draws };
}

const ROW_ITEMS: SearchItem[] = [
  { kind: "header", key: "h", title: "Recent searches" },
  { kind: "recent", key: "r", text: "clinic", first: true, last: false },
  { kind: "showAllRecents", key: "s", first: false, last: true },
  { kind: "message", key: "m", row: searchRow(), first: true, last: true },
  { kind: "memory", key: "x", memory: memory(), first: true, last: true },
  {
    kind: "viewAll",
    key: "v",
    section: "messages",
    first: false,
    last: true,
  },
  {
    kind: "note",
    key: "n",
    text: "More results",
    tone: "info",
    action: "load-more",
  },
  {
    kind: "note",
    key: "f",
    text: "Shared memories never include other members' messages.",
    tone: "footer",
  },
];

test("the list is virtualized, keyed and typed by row, padded for the home indicator, and reads on at its end", () => {
  useThemeKind("ios-glass");
  const { element, props, calls } = list(ROW_ITEMS);
  expect((element as Node).type).toBe("FlashList");
  expect(props.data).toBe(ROW_ITEMS);
  expect(props.keyExtractor(ROW_ITEMS[4]!)).toBe("x");
  expect(ROW_ITEMS.map((item) => props.getItemType(item))).toEqual([
    "header",
    "recent",
    "showAllRecents",
    "message",
    "memory",
    "viewAll",
    "note",
    "note",
  ]);
  // Rows sit in their groups, inset from the edge by the group; headers and notes pad themselves.
  expect(props.contentContainerStyle).toEqual({
    paddingTop: 16,
    paddingBottom: 66,
  });
  props.onEndReached();
  expect(calls).toEqual(["end"]);
  expect((element as Node).props).toMatchObject({
    keyboardShouldPersistTaps: "handled",
    keyboardDismissMode: "on-drag",
    automaticallyAdjustKeyboardInsets: true,
    // Under the native bar the list starts below it and scrolls beneath it.
    contentInsetAdjustmentBehavior: "automatic",
  });
  // The scope and sort controls are the list's header, above the first row, with the side padding the rows do not have.
  const header = render((element as Node).props.ListHeaderComponent);
  expect(styleOf(header as Node)).toEqual({ paddingHorizontal: 16 });
  expect(
    nodes(header, "View").some((node) => node.props.testID === "controls"),
  ).toBe(true);
});

test("each kind of row draws as a row of the plain list and does what it says when pressed", () => {
  useThemeKind("ios-glass");
  const { draws, calls } = list(ROW_ITEMS);
  const recent = draws(ROW_ITEMS[1]!);
  expect(symbols(recent, "clock")).toHaveLength(1);
  (pressable(recent, "clinic").props.onPress as () => void)();
  const all = draws(ROW_ITEMS[2]!);
  (pressable(all, "View all recent searches…").props.onPress as () => void)();
  const message = draws(ROW_ITEMS[3]!);
  (nodes(message, "Pressable")[0]?.props.onPress as () => void)();
  const memoryRow = draws(ROW_ITEMS[4]!);
  (nodes(memoryRow, "Pressable")[0]?.props.onPress as () => void)();
  const viewAll = draws(ROW_ITEMS[5]!);
  expect(styleOf(nodes(viewAll, "Text")[0]!).color).toBe(
    env.theme.tokens.primary,
  );
  (pressable(viewAll, "View all messages…").props.onPress as () => void)();
  const more = draws(ROW_ITEMS[6]!);
  (nodes(more, "Pressable")[0]?.props.onPress as () => void)();
  expect(calls).toEqual([
    "restore clinic",
    "all recents",
    "message",
    "sources m1",
    "view messages",
    "note load-more",
  ]);
  // A footer is a caption with nothing to press.
  const footer = draws(ROW_ITEMS[7]!);
  expect(nodes(footer, "Pressable")).toHaveLength(0);
  expect(styleOf(nodes(footer, "Text")[0]!).fontSize).toBe(13);
});

test("the first header sits at the top of the list and later ones keep their space above", () => {
  useThemeKind("ios-glass");
  const { draws } = list(ROW_ITEMS);
  const marginTop = (index: number) =>
    nodes(draws(ROW_ITEMS[0]!, index), "View")
      .map(styleOf)
      .find((style) => style.marginTop !== undefined)?.marginTop;
  expect(marginTop(0)).toBe(0);
  expect(marginTop(3)).toBe(28);
});

test("each section's rows are one group under its header: an inset grouped card on iOS with hairlines between rows, Material's segmented list on Android, and neither draws glass or a shadow", () => {
  const dividers = (tree: unknown) =>
    nodes(tree, "View").filter(
      (node) =>
        styleOf(node).height === 1 && styleOf(node).position === "absolute",
    );
  // The outermost view of a row is its segment of the group.
  const segment = (tree: unknown) => styleOf(nodes(tree, "View")[0]!);
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const ios = kind === "ios";
    const { card } = env.theme.radius;
    const inner = ios ? 0 : 4;
    const { draws } = list(ROW_ITEMS);
    const drawn = ROW_ITEMS.map((item, index) => draws(item, index));
    for (const tree of drawn) {
      expect(nodes(tree, "GlassView")).toHaveLength(0);
      expect(decorations(tree)).toEqual([]);
    }
    // recent starts its group, showAllRecents ends it; the message is a group of one.
    expect(segment(drawn[1])).toMatchObject({
      marginHorizontal: 16,
      backgroundColor: env.theme.tokens.card,
      overflow: "hidden",
      borderTopLeftRadius: card,
      borderTopRightRadius: card,
      borderBottomLeftRadius: inner,
      borderBottomRightRadius: inner,
      marginBottom: ios ? 0 : 2,
    });
    expect(segment(drawn[2])).toMatchObject({
      borderTopLeftRadius: inner,
      borderBottomLeftRadius: card,
      marginBottom: 0,
    });
    expect(segment(drawn[3])).toMatchObject({
      borderTopLeftRadius: card,
      borderBottomRightRadius: card,
    });
    // On iOS a hairline divides the rows of a group, never under its last.
    expect(dividers(drawn[1])).toHaveLength(ios ? 1 : 0);
    expect(dividers(drawn[2])).toHaveLength(0);
    expect(dividers(drawn[3])).toHaveLength(0);
    expect(
      dividers(draws({ ...ROW_ITEMS[3]!, last: false } as SearchItem)),
    ).toHaveLength(ios ? 1 : 0);
    // Headers and notes line up with the rows' text inside the group: 32 from the edge.
    const header = nodes(drawn[0], "View");
    expect(
      Number(styleOf(header[0]!).paddingHorizontal) +
        Number(styleOf(header[1]!).paddingHorizontal),
    ).toBe(32);
    const footer = nodes(drawn[7], "View")[0]!;
    expect(styleOf(footer).paddingHorizontal).toBe(32);
  }
});

test("a note that waits is the system's activity indicator with its words, and a note with an action is a full-height row that highlights when pressed", () => {
  useThemeKind("ios");
  const { draws } = list(ROW_ITEMS);
  const waiting = draws({
    kind: "note",
    key: "w",
    text: "Searching…",
    tone: "info",
    busy: true,
  });
  const indicator = nodes(waiting, "View").find(
    (node) => node.props.accessibilityRole === "progressbar",
  );
  expect(indicator?.props.accessibilityLabel).toBe("Searching…");
  expect(nodes(waiting, "Pressable")).toHaveLength(0);
  const more = nodes(draws(ROW_ITEMS[6]!), "Pressable")[0]!;
  expect(styleOf(more).minHeight).toBe(44);
  expect(pressedStyle(more).backgroundColor).toBe(env.theme.tokens.pressed);
  useThemeKind("android");
  const android = nodes(list(ROW_ITEMS).draws(ROW_ITEMS[6]!), "Pressable")[0]!;
  expect(styleOf(android).minHeight).toBe(48);
  expect(android.props.android_ripple).toMatchObject({
    color: env.theme.tokens.pressed,
  });
});
