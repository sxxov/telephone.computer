import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { MemoryResult } from "../../../packages/client/messenger/src/features/memories/results";
import type { SearchItem } from "../../../packages/client/messenger/src/features/search/items";
import type { SearchRow } from "../../../packages/client/messenger/src/features/search/merge";
import {
  decorations,
  draw,
  iconNames,
  load,
  modifierOf,
  nodes,
  symbols,
  pressable,
  render,
  styleOf,
  text,
  touchHeight,
  env,
  useThemeKind,
  type Node,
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
const SourceRow = await load(
  feature("memories/components/SourceRow.tsx"),
  "SourceRow",
);
const SourcesContent = await load(
  feature("memories/components/SourcesContent.tsx"),
  "SourcesContent",
);
const MessageResultRow = await load(
  feature("search/components/MessageResultRow.tsx"),
  "MessageResultRow",
);
const SearchHeader = await load(
  feature("search/components/SearchHeader.tsx"),
  "SearchHeader",
);
const SearchList = await load(
  feature("search/components/SearchList.tsx"),
  "SearchList",
);

const NOW = Date.parse("2026-10-17T12:00:00");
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
    "Tan family · 12 Oct",
    "Family Space",
    "2 sources",
  ]);
  const chips = nodes(tree, "View").filter(
    (node) => node.props.accessibilityRole === "text",
  );
  expect(chips.map((node) => styleOf(node).backgroundColor)).toEqual([
    env.theme.colors.tintContainer,
    env.theme.colors.fill,
  ]);
  expect(symbols(tree, "space")).toHaveLength(1);
  expect(symbols(tree, "messenger")).toHaveLength(0);
  expect(symbols(tree, "whatsapp")).toHaveLength(1);
  const press = pressable(
    tree,
    "Ah Ma's clinic check-up is every second Saturday. Yours. Tan family, 12 Oct. Family Space. 2 sources",
  );
  expect(press.props.accessibilityHint).toBe(
    "Shows the messages it comes from",
  );
  (press.props.onPress as () => void)();
  expect(opened.map((entry: r<MemoryResult>) => entry.id)).toEqual(["m1"]);
  expect(decorations(tree)).toEqual([]);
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
    color: env.theme.colors.labelSecondary,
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
  expect(styleOf(owner!).backgroundColor).toBe(env.theme.colors.fill);
  expect(symbols(tree, "space")).toHaveLength(0);
  const unnamed = row({
    chat: { chatKey: chatKeyOf(1), network: null, title: "Tan family" },
  });
  expect(nodes(unnamed.tree, "Text").map(text)).toContain(
    "Tan family · 12 Oct",
  );
});

function source(
  display: r<Record<string, unknown>>,
  over: r<Record<string, unknown>> = {},
) {
  const opened: string[] = [];
  const tree = draw(SourceRow, {
    chat: memory().chat,
    sentAt: "2026-10-12T09:03:00",
    now: NOW,
    sender: "Auntie Grace",
    display,
    onOpenInChat: () => opened.push("opened"),
    ...over,
  });
  return { tree, opened };
}

test("an own source shows the chat, sender and time, a one-line quote and a link into the chat", () => {
  useThemeKind("ios-glass");
  const { tree, opened } = source({
    kind: "present",
    message: { senderId: "g", snippet: "Ah Ma's check-up every 2nd Saturday" },
  });
  expect(nodes(tree, "Text").map(text)).toEqual([
    "TF",
    "Tan family",
    "Auntie Grace · 12 Oct, 9:03",
    "“Ah Ma's check-up every 2nd Saturday”",
  ]);
  expect(nodes(tree, "GlassView")).toHaveLength(1);
  (pressable(tree, "Open in chat").props.onPress as () => void)();
  expect(opened).toEqual(["opened"]);
  // The link is a text button whose label frame is its 44 pt touch area.
  const link = pressable(tree, "Open in chat").props.native as Node;
  expect(
    modifierOf(nodes(link.props.children, "SwiftText")[0]!, "frame"),
  ).toMatchObject({ minHeight: 44 });
});

test("a source that is gone, unchecked, still being looked for or another member's shows no quote and says why", () => {
  useThemeKind("ios-glass");
  const gone = source({ kind: "deleted" }, { sender: null });
  expect(nodes(gone.tree, "Text").map(text)).toEqual([
    "TF",
    "Tan family",
    "12 Oct, 9:03",
    "Deleted from the phone",
  ]);
  expect(symbols(gone.tree, "info")).toHaveLength(1);
  expect(nodes(gone.tree, "Pressable")).toHaveLength(0);
  const unchecked = source({ kind: "unchecked" });
  expect(nodes(unchecked.tree, "Text").map(text)).toContain(
    "Could not check this phone",
  );
  const checking = source({ kind: "checking" });
  expect(nodes(checking.tree, "Text").map(text)).toContain(
    "Looking on this phone…",
  );
  const other = source({ kind: "other", owner: "Mei" }, { sender: "Mei" });
  expect(nodes(other.tree, "Text").map(text)).toEqual([
    "TF",
    "Tan family",
    "Mei · 12 Oct, 9:03",
    "Mei's message — only Mei can open it",
  ]);
  expect(symbols(other.tree, "lock")).toHaveLength(1);
  expect(nodes(other.tree, "Pressable")).toHaveLength(0);
});

const ENTRIES = [
  {
    key: "a",
    sentAt: "2026-10-12T09:03:00",
    sender: "Auntie Grace",
    display: {
      kind: "present",
      message: { senderId: "g", snippet: "Every 2nd Saturday" },
    },
  },
  {
    key: "b",
    sentAt: "2026-09-28T06:20:00",
    sender: null,
    display: { kind: "deleted" },
  },
];

function sheet(over: r<Record<string, unknown>> = {}) {
  const calls = { deleted: 0, back: 0, chat: 0 };
  const tree = draw(SourcesContent, {
    memory: memory(),
    sources: ENTRIES,
    step: "idle",
    now: NOW,
    onOpenInChat: () => {
      calls.chat += 1;
    },
    onDelete: () => {
      calls.deleted += 1;
    },
    onBackToSearch: () => {
      calls.back += 1;
    },
    ...over,
  });
  return { tree, calls };
}

test("the Sources sheet shows the memory, who owns it, where and when, and the messages it cites", () => {
  useThemeKind("ios-glass");
  const { tree } = sheet();
  const strings = nodes(tree, "Text").map(text);
  expect(strings.slice(0, 4)).toEqual([
    "Ah Ma's clinic check-up is every second Saturday",
    "Yours",
    "Family Space · 12 Oct",
    "Cited from 2 messages",
  ]);
  expect(strings).toContain("Deleted from the phone");
  expect(strings).toContain(
    "Message text stays on the phone it was sent from. Only the memory is shared.",
  );
  expect(symbols(tree, "memory")).toHaveLength(1);
  expect(nodes(tree, "GlassView")).toHaveLength(3);
});

test("only the person's own memory can be deleted, and a shared one has no Delete", () => {
  useThemeKind("ios-glass");
  const { tree, calls } = sheet();
  const del = pressable(tree, "Delete this memory");
  expect(styleOf(nodes(del, "Text")[0]!).color).toBe(
    env.theme.colors.destructive,
  );
  expect(touchHeight(del)).toBeGreaterThanOrEqual(44);
  expect(symbols(tree, "trash")[0]?.props.tintColor).toBe(
    env.theme.colors.destructive,
  );
  (del.props.onPress as () => void)();
  expect(calls.deleted).toBe(1);
  const shared = sheet({
    memory: memory({
      owner: { kind: "shared", name: "Mei", tenantId: "user-mei" },
    }),
    sources: [
      {
        key: "a",
        sentAt: "2026-10-12T09:03:00",
        sender: "Mei",
        display: { kind: "other", owner: "Mei" },
      },
    ],
  });
  expect(nodes(shared.tree, "Pressable")).toHaveLength(0);
  expect(nodes(shared.tree, "Text").map(text)).toContain("Shared by Mei");
  expect(nodes(shared.tree, "Text").map(text)).not.toContain(
    "Delete this memory",
  );
});

test("while a memory is being deleted its Delete is disabled, and a failed delete says so beneath it", () => {
  useThemeKind("ios-glass");
  const deleting = sheet({ step: "deleting" });
  expect(pressable(deleting.tree, "Delete this memory").props.disabled).toBe(
    true,
  );
  const failed = sheet({ step: "failed" });
  expect(nodes(failed.tree, "Text").map(text)).toContain(
    "Couldn't delete this memory. Try again.",
  );
  expect(pressable(failed.tree, "Delete this memory").props.disabled).toBe(
    false,
  );
});

test("after a delete the sheet says the memory is gone and offers Back to search", () => {
  useThemeKind("ios-glass");
  const { tree, calls } = sheet({ step: "deleted" });
  expect(nodes(tree, "Text").map(text)).toEqual([
    "Memory deleted",
    "It will no longer be used for suggestions.",
  ]);
  expect(symbols(tree, "check")).toHaveLength(1);
  (pressable(tree, "Back to search").props.onPress as () => void)();
  expect(calls.back).toBe(1);
  expect(nodes(tree, "Pressable")).toHaveLength(1);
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
  expect(texts.map(text)).toContain("09:12");
  const bold = texts.filter(
    (node) => styleOf(node).fontWeight === "600" && text(node) === "clinic",
  );
  expect(bold).toHaveLength(1);
  const press = pressable(
    tree,
    "Tan family, WhatsApp, 09:12. Can someone pick up Ah Ma from the clinic at 11?",
  );
  expect(press.props.accessibilityHint).toBe("Opens the chat");
  (press.props.onPress as () => void)();
  expect(opened).toHaveLength(1);
  expect(symbols(tree, "whatsapp")).toHaveLength(1);
  // A removed message shows what the phone shows for it, never a blank.
  const removed = draw(MessageResultRow, {
    row: searchRow({ removed: true, text: "" }),
    query: "clinic",
    now: NOW,
    onOpen: noop,
  });
  expect(nodes(removed, "Text").map(text)).toContain("Message removed");
});

function header(over: r<Record<string, unknown>> = {}) {
  const calls = {
    tabs: [] as string[],
    sort: 0,
    close: 0,
    submitted: [] as string[],
    clear: 0,
  };
  const tree = draw(SearchHeader, {
    state: { draft: "", query: "", tab: "all", sort: "relevance" },
    chatName: null,
    onChange: noop,
    onSubmit: (value: string) => calls.submitted.push(value),
    onClear: () => {
      calls.clear += 1;
    },
    onTab: (tab: string) => calls.tabs.push(tab),
    onOpenSort: () => {
      calls.sort += 1;
    },
    onClose: () => {
      calls.close += 1;
    },
    ...over,
  });
  return { tree, calls };
}

test("the sheet's top is the field with a Close circle, then the scope tabs and an icon-only sort button", () => {
  useThemeKind("ios-glass");
  const { tree, calls } = header();
  const [input] = nodes(tree, "TextInput");
  expect(input?.props).toMatchObject({
    placeholder: "Search messages and memories",
    accessibilityLabel: "Search messages and memories",
    autoFocus: true,
    maxLength: 256,
  });
  const tabs = nodes(tree, "Pressable").filter(
    (node) => node.props.accessibilityRole === "tab",
  );
  expect(tabs.map((node) => node.props.accessibilityLabel)).toEqual([
    "All",
    "Messages",
    "Memories",
  ]);
  (tabs[2]?.props.onPress as () => void)();
  expect(calls.tabs).toEqual(["memories"]);
  const sort = pressable(tree, "Sort results");
  expect(nodes(sort, "Text")).toHaveLength(0);
  expect(iconNames(sort.props.native)).toEqual(["sort"]);
  expect(modifierOf(sort.props.native as Node, "buttonStyle").style).toBe(
    "glass",
  );
  (sort.props.onPress as () => void)();
  (pressable(tree, "Close search").props.onPress as () => void)();
  expect([calls.sort, calls.close]).toEqual([1, 1]);
  expect(iconNames(pressable(tree, "Close search").props.native)).toEqual([
    "close",
  ]);
});

test("a chat search holds the chat's name as a token in the field and searches that chat", () => {
  useThemeKind("ios-glass");
  const { tree } = header({ chatName: "Tan family" });
  const [input] = nodes(tree, "TextInput");
  expect(input?.props).toMatchObject({
    placeholder: "Search this chat",
    accessibilityLabel: "Search Tan family",
  });
  const token = nodes(tree, "View").find(
    (node) => node.props.accessibilityLabel === "Searching in Tan family",
  );
  expect(text(token)).toBe("Tan family");
});

function list(items: readonly SearchItem[]) {
  const calls: string[] = [];
  const element = draw(SearchList, {
    items,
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
  { kind: "recent", key: "r", text: "clinic", position: "first" },
  { kind: "showAllRecents", key: "s", position: "last" },
  { kind: "message", key: "m", row: searchRow(), position: "only" },
  { kind: "memory", key: "x", memory: memory(), position: "only" },
  { kind: "viewAll", key: "v", section: "messages", position: "last" },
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
  expect(props.contentContainerStyle).toMatchObject({
    paddingHorizontal: 16,
    paddingBottom: 66,
  });
  props.onEndReached();
  expect(calls).toEqual(["end"]);
  expect((element as Node).props).toMatchObject({
    keyboardShouldPersistTaps: "handled",
    keyboardDismissMode: "on-drag",
    automaticallyAdjustKeyboardInsets: true,
  });
});

test("each kind of row draws as its card row and does what it says when pressed", () => {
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
  expect(styleOf(nodes(viewAll, "Text")[0]!).color).toBe(env.theme.colors.tint);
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
    styleOf(nodes(draws(ROW_ITEMS[0]!, index), "View")[0]!).marginTop;
  expect(marginTop(0)).toBe(0);
  expect(marginTop(3)).toBe(28);
});

test("on Android the rows are Material segments with no glass and no shadows", () => {
  useThemeKind("android");
  const { draws } = list(ROW_ITEMS);
  const drawn = ROW_ITEMS.map((item, index) => draws(item, index));
  for (const tree of drawn) {
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(decorations(tree)).toEqual([]);
  }
  expect(styleOf(nodes(drawn[4], "View")[0]!).borderBottomLeftRadius).toBe(16);
  expect(nodes(source({ kind: "deleted" }).tree, "GlassView")).toHaveLength(0);
});
