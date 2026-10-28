import { expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import type { MemoryResult } from "../../../packages/client/messenger/src/features/memories/results";
import type { SearchItem } from "../../../packages/client/messenger/src/features/search/items";
import type { SearchRow } from "../../../packages/client/messenger/src/features/search/merge";
import { initialSearch } from "../../../packages/client/messenger/src/features/search/state";
import {
  decorations,
  draw,
  env,
  everyNode,
  loadSource,
  logos,
  modifierOf,
  mount,
  nodes,
  pressable,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
import { warmRoles } from "./ui-glyph.support";
import "./ui-list.support";
import { photoOf } from "./chat-photo.support";
import { chat, chatKeyOf, connection, message } from "./read-model.support";
import { mergeChats } from "../../../packages/client/messenger/src/features/chats/merge";

// Search's results on the kit (UL-22, ui.md 3.6): which kit parts each item
// of the list is drawn with, with which words, and what pressing it does. The
// kit's own contract tests pin how those parts look.

// Who sent a match is read from the read model: here the sender's name and photo come from a fixed profile.
await mock.module(
  fileURLToPath(
    new URL(
      "../../../packages/client/messenger/src/features/search/sender.ts",
      import.meta.url,
    ),
  ),
  () => ({
    useResultSender: () => ({
      name: { main: "Mei Lin" },
      photo: "file:///mei.jpg",
      onPhotoError: () => undefined,
    }),
  }),
);

const SearchResults = await loadSource(
  "features/search/components/SearchResults.tsx",
  "SearchResults",
);
const SearchItemView = await loadSource(
  "features/search/components/SearchItemView.tsx",
  "SearchItemView",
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
const ONE = { first: true, last: true, segment: { index: 0, count: 1 } };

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

/** One item drawn as the list draws it, with what its presses did in `calls`. */
function item(entry: r<SearchItem>, first = false, inChat = false) {
  const calls: string[] = [];
  const tree = draw(SearchItemView, {
    item: entry,
    first,
    actions: {
      query: "clinic",
      inChat: inChat,
      now: NOW,
      onRestore: (said: string) => calls.push(`restore ${said}`),
      onShowAllRecents: () => calls.push("all recents"),
      onOpenMessage: (row: r<SearchRow>) => calls.push(`open ${row.key}`),
      onOpenSources: (found: r<MemoryResult>) =>
        calls.push(`sources ${found.id}`),
      onViewAll: (section: string) => calls.push(`view all ${section}`),
      onNote: (action: string) => calls.push(`note ${action}`),
    },
  });
  return { tree, calls };
}

const onAndroid = () => {
  env.system.os = "android";
};
const onIos = () => {
  env.system.os = "ios";
};
const press = (node: r<Node>) => (node.props.onPress as () => void)();
const words = (tree: unknown) => everyNode(tree).map(text);

test("a memory is the kit's one memory row: its words, whose it is, the chat and day, its Space and how many it cites; it opens its sources", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const { tree, calls } = item({
      kind: "memory",
      key: "memory:own:m1",
      memory: memory(),
      ...ONE,
    });
    const said = [
      "Ah Ma's clinic check-up is every second Saturday",
      "Yours",
      `Tan family · ${DAY}`,
      "Family Space",
      "2 sources",
    ];
    for (const part of said) expect(words(tree)).toContain(part);
    expect(logos(tree)).toEqual(["whatsapp"]);
    press(pressable(tree, said.join(". ")));
    expect(calls).toEqual(["sources m1"]);
  }
});

test("a replaced memory is struck through in the secondary tone with what replaced it; another member's names them, and a chat in no Space shows none", () => {
  useThemeKind("ios");
  const { tree } = item({
    kind: "memory",
    key: "m",
    memory: memory({
      owner: { kind: "shared", name: "Mei", tenantId: "t-mei" },
      spaceName: null,
      replacedBy: { text: "Ah Ma's check-up moved to Fridays" },
    }),
    ...ONE,
  });
  const struck = nodes(tree, "Text").find(
    (node) => text(node) === "Ah Ma's clinic check-up is every second Saturday",
  );
  expect(styleOf(struck!).textDecorationLine).toBe("line-through");
  expect(styleOf(struck!).color).toBe(env.theme.color.text.secondary);
  expect(words(tree)).toContain(
    "Replaced by “Ah Ma's check-up moved to Fridays”",
  );
  expect(words(tree)).toContain("Shared by Mei");
  expect(words(tree).some((said) => said.endsWith(" Space"))).toBe(false);
});

test("a message is a row at the chat density: the chat's avatar with its network, the name, the time, the snippet with the searched word marked; it opens the chat", () => {
  useThemeKind("ios");
  const { tree, calls } = item({
    kind: "message",
    key: "message:1",
    row: searchRow(),
    ...ONE,
  });
  expect(words(tree)).toContain("Tan family");
  expect(words(tree)).toContain(CLOCK);
  const marked = nodes(tree, "Text").filter(
    (node) => text(node) === "clinic" && styleOf(node).fontWeight !== undefined,
  );
  expect(marked).toHaveLength(1);
  expect(logos(tree)).toEqual(["whatsapp"]);
  press(
    pressable(
      tree,
      `Tan family, WhatsApp, ${CLOCK}. Can someone pick up Ah Ma from the clinic at 11?`,
    ),
  );
  expect(calls).toEqual(["open whatsapp:1:9"]);
  // A removed message shows what the phone shows for it, never a blank.
  const removed = item({
    kind: "message",
    key: "message:2",
    row: searchRow({ removed: true, text: "" }),
    ...ONE,
  });
  expect(words(removed.tree)).toContain("Message removed");
});

test("a message result draws its chat's own photo and shape, as Chats does, when the chat is among those the phone lists (AD5-7)", () => {
  useThemeKind("ios");
  const [listed] = mergeChats([
    {
      connection: { version: 1 as const, ...connection("whatsapp") },
      chats: [
        {
          ...chat("whatsapp", 1, 50),
          title: "Tan family",
          avatar: "photo-1",
          kind: "group" as const,
        },
      ],
      more: false,
    },
  ]).rows;
  const withChat = item({
    kind: "message",
    key: "message:1",
    row: { ...searchRow(), chat: listed! },
    ...ONE,
  });
  expect(nodes(withChat.tree, "Image").map((one) => one.props.source)).toEqual([
    { uri: photoOf("photo-1") },
  ]);
  // A chat the phone has not listed yet is drawn as its monogram.
  const without = item({
    kind: "message",
    key: "message:2",
    row: searchRow(),
    ...ONE,
  });
  expect(nodes(without.tree, "Image")).toHaveLength(0);
});

test("in a group chat's own search each result leads with its sender's name and avatar, not the chat's; elsewhere the chat leads (AD5-7)", () => {
  useThemeKind("ios");
  const [listed] = mergeChats([
    {
      connection: { version: 1 as const, ...connection("whatsapp") },
      chats: [
        {
          ...chat("whatsapp", 1, 50),
          title: "Tan family",
          kind: "group" as const,
        },
      ],
      more: false,
    },
  ]).rows;
  const entry = {
    kind: "message",
    key: "message:1",
    row: { ...searchRow(), chat: listed! },
    ...ONE,
  } as const;
  const inGroup = item(entry, false, true);
  expect(words(inGroup.tree)).toContain("Mei Lin");
  expect(words(inGroup.tree)).not.toContain("Tan family");
  expect(nodes(inGroup.tree, "Image").map((one) => one.props.source)).toEqual([
    { uri: "file:///mei.jpg" },
  ]);
  // No network badge: every result is from this one chat.
  expect(logos(inGroup.tree)).toEqual([]);
  press(
    pressable(
      inGroup.tree,
      `Mei Lin, ${CLOCK}. Can someone pick up Ah Ma from the clinic at 11?`,
    ),
  );
  expect(inGroup.calls).toEqual(["open whatsapp:1:9"]);
  // Searching every chat, the chat leads; so does a direct chat's own search.
  expect(words(item(entry).tree)).toContain("Tan family");
  const [direct] = mergeChats([
    {
      connection: { version: 1 as const, ...connection("whatsapp") },
      chats: [chat("whatsapp", 2, 50)],
      more: false,
    },
  ]).rows;
  expect(
    words(
      item({ ...entry, row: { ...searchRow(), chat: direct! } }, false, true)
        .tree,
    ),
  ).toContain("Tan family");
});

test('a person\'s name is set as Chats sets it: the number in the title role and the "~push name" lighter beside it, never one run (AD5-7)', () => {
  useThemeKind("ios");
  const [listed] = mergeChats([
    {
      connection: { version: 1 as const, ...connection("whatsapp") },
      chats: [
        {
          ...chat("whatsapp", 3, 50),
          title: "+1 555-010-0006 ~Ben",
          titleNote: "~Ben",
        },
      ],
      more: false,
    },
  ]).rows;
  const row = searchRow();
  const tree = item({
    kind: "message",
    key: "message:3",
    row: {
      ...row,
      match: { ...row.match, title: "+1 555-010-0006 ~Ben" },
      chat: listed!,
    },
    ...ONE,
  }).tree;
  // The note is its own, lighter text after the number; the number is the title's own words.
  const note = everyNode(tree).find((node) => text(node) === " ~Ben");
  expect(note).toBeDefined();
  expect(styleOf(note!).color).toBe(env.theme.color.text.secondary);
  const title = everyNode(tree).find(
    (node) => text(node) === "+1 555-010-0006 ~Ben",
  );
  expect(title).toBeDefined();
  expect(styleOf(title!).color).not.toBe(env.theme.color.text.secondary);
});

test("recent searches, View all recent searches… and the View all rows do what they say", () => {
  useThemeKind("android");
  const recent = item({
    kind: "recent",
    key: "recent:satay",
    text: "satay",
    ...ONE,
  });
  press(pressable(recent.tree, "satay"));
  const all = item({ kind: "showAllRecents", key: "recent:all", ...ONE });
  press(pressable(all.tree, "View all recent searches…"));
  const messages = item({
    kind: "viewAll",
    key: "all:messages",
    section: "messages",
    ...ONE,
  });
  press(pressable(messages.tree, "View all messages…"));
  const memories = item({
    kind: "viewAll",
    key: "all:memories",
    section: "memories",
    ...ONE,
  });
  press(pressable(memories.tree, "View all memories…"));
  expect([
    ...recent.calls,
    ...all.calls,
    ...messages.calls,
    ...memories.calls,
  ]).toEqual([
    "restore satay",
    "all recents",
    "view all messages",
    "view all memories",
  ]);
});

test("a section's header is the kit's list header, with no space above the list's first; the shared note is the group's footer", () => {
  useThemeKind("ios");
  const first = item(
    { kind: "header", key: "header:messages", title: "Messages on this phone" },
    true,
  );
  const later = item({ kind: "header", key: "h", title: "Memories" });
  expect(words(first.tree)).toContain("Messages on this phone");
  expect(styleOf(everyNode(first.tree)[0]!).marginTop).toBe(0);
  expect(styleOf(everyNode(later.tree)[0]!).marginTop).toBe(
    env.theme.layout.section,
  );
  const footer = item({
    kind: "note",
    key: "note:shared",
    text: "Shared memories never include other members' messages.",
    tone: "footer",
  });
  expect(words(footer.tree)).toContain(
    "Shared memories never include other members' messages.",
  );
});

test("notes: a wait shows the spinner with its words, a failure offers Try again, more to read is a button, the rest are words in the list's place", () => {
  useThemeKind("ios");
  const waiting = item({
    kind: "note",
    key: "n1",
    text: "Searching…",
    tone: "info",
    busy: true,
  });
  expect(words(waiting.tree)).toContain("Searching…");
  const failed = item({
    kind: "note",
    key: "n2",
    text: "Instagram messages could not be searched.",
    tone: "error",
    action: "retry-messages",
  });
  expect(words(failed.tree)).toContain(
    "Instagram messages could not be searched.",
  );
  const more = item({
    kind: "note",
    key: "n3",
    text: "More results",
    tone: "info",
    action: "load-more",
  });
  const none = item({
    kind: "note",
    key: "n4",
    text: "No messages match.",
    tone: "info",
  });
  expect(words(none.tree)).toContain("No messages match.");
  // The failure's and the more note's buttons report their actions; plain words press nothing.
  const buttons = (tree: unknown) =>
    everyNode(tree).filter((node) => typeof node.props.onPress === "function");
  for (const button of buttons(failed.tree)) press(button);
  for (const button of buttons(more.tree)) press(button);
  expect([...failed.calls, ...more.calls]).toEqual([
    "note retry-messages",
    "note load-more",
  ]);
  expect(buttons(none.tree)).toHaveLength(0);
  expect(buttons(waiting.tree)).toHaveLength(0);
});

test("a section still being searched draws placeholder rows in its group, the first naming the wait for a screen reader, and no line of words (OWN-6)", () => {
  useThemeKind("ios");
  const row = (index: number, section: "messages" | "memories") =>
    item({
      kind: "skeleton",
      key: `s${String(index)}`,
      section,
      first: index === 0,
      last: index === 2,
      segment: { index, count: 3 },
    });
  const spoken = (tree: unknown) =>
    everyNode(tree).map((node) => node.props.accessibilityLabel);
  expect(spoken(row(0, "messages").tree)).toContain("Searching messages");
  expect(spoken(row(0, "memories").tree)).toContain("Searching memories");
  expect(spoken(row(1, "messages").tree)).not.toContain("Searching messages");
  expect(
    everyNode(row(1, "messages").tree).filter(
      (node) => typeof node.props.onPress === "function",
    ),
  ).toHaveLength(0);
});

/** The results with a fake search, and what its controls did. */
function results(kind: "ios" | "android", items: readonly r<SearchItem>[]) {
  useThemeKind(kind);
  const calls: string[] = [];
  const search = {
    state: { ...initialSearch("all"), query: "clinic" },
    items,
    onEndReached: () => calls.push("more"),
    tab: (tab: string) => calls.push(`tab ${tab}`),
    sort: (sort: string) => calls.push(`sort ${sort}`),
    restore: () => undefined,
    showAllRecents: () => undefined,
    viewAll: () => undefined,
    note: () => undefined,
  };
  const go = { openMessage: () => undefined, openSources: () => undefined };
  const shown = mount(SearchResults, { search, go });
  return { tree: shown.tree, calls };
}

const ITEMS: readonly SearchItem[] = [
  { kind: "header", key: "header:messages", title: "Messages on this phone" },
  { kind: "message", key: "message:1", row: searchRow(), ...ONE },
  { kind: "header", key: "header:memories", title: "Memories" },
  { kind: "memory", key: "memory:own:m1", memory: memory(), ...ONE },
];

test("the results are one virtualised list on the page tone: the scope and Sort over its first header, its rows lighter than the page, read on at its end", () => {
  for (const kind of ["ios", "android"] as const) {
    const { tree, calls } = results(kind, ITEMS);
    const [list] = nodes(tree, "FlashList");
    expect((list?.props.data as readonly unknown[]).length).toBe(4);
    const kinds = ITEMS.map((entry) =>
      (list?.props.getItemType as (one: unknown) => string)(entry),
    );
    expect(kinds).toEqual(["header", "message", "header", "memory"]);
    (list?.props.onEndReached as () => void)();
    expect(calls).toEqual(["more"]);
    // The page under the groups is the ladder's base; each row is a segment on the raised step (§0 R-1).
    const fills = everyNode(tree)
      .map((node) => styleOf(node).backgroundColor)
      .filter((fill) => fill !== undefined);
    expect(fills[0]).toBe(env.theme.color.surface.screen.base);
    expect(fills).toContain(env.theme.color.surface.screen.raised);
    expect(decorations(tree)).toEqual([]);
    // The scope comes before the first header.
    const said = words(tree);
    expect(said.indexOf("Memories")).toBeGreaterThan(-1);
    expect(said.indexOf("Messages on this phone")).toBeGreaterThan(-1);
  }
});

test("on iOS Sort is a standard icon button that opens the system menu, the order in use checked by the system", () => {
  const { tree, calls } = results("ios", ITEMS);
  const [menu] = nodes(tree, "SwiftMenu");
  expect(modifierOf(menu!, "accessibilityLabel").label).toContain(
    "Sort results",
  );
  const options = nodes(menu, "Toggle");
  expect(options.map((node) => node.props.label)).toEqual([
    "Relevance",
    "Newest first",
    "Oldest first",
  ]);
  expect(options.map((node) => node.props.isOn)).toEqual([true, false, false]);
  (options[2]?.props.onIsOnChange as (on: boolean) => void)(true);
  expect(calls).toEqual(["sort oldest"]);
  expect(nodes(tree, "Modal")).toHaveLength(0);
});

test("on Android the scope is the filter pills of every filter (§0 R-7, AD0-39), and Sort opens the Material module's menu", async () => {
  onAndroid();
  useThemeKind("android");
  await warmRoles(["sort", "check"], env.theme.color.text.primary);
  const { tree, calls } = results("android", ITEMS);
  expect(nodes(tree, "SegmentedButton")).toHaveLength(0);
  const pills = nodes(tree, "ChipView");
  expect(pills.map((pill) => pill.props.label)).toEqual([
    "All",
    "Messages",
    "Memories",
  ]);
  expect(pills.map((pill) => pill.props.selected)).toEqual([
    true,
    false,
    false,
  ]);
  (pills[1]?.props.onChipPress as () => void)();
  const [menu] = nodes(tree, "MenuButtonView");
  const items = menu?.props.items as { label: string; checked?: boolean }[];
  expect(items.map((entry) => entry.label)).toEqual([
    "Relevance",
    "Newest first",
    "Oldest first",
  ]);
  expect(items.map((entry) => entry.checked)).toEqual([true, false, false]);
  (menu?.props.onItemChosen as (event: unknown) => void)({
    nativeEvent: { key: "newest" },
  });
  expect(calls).toEqual(["tab messages", "sort newest"]);
  onIos();
});

const SearchControls = await loadSource(
  "features/search/components/SearchControls.tsx",
  "SearchControls",
);

test("the scope pills and Sort share one line at every text size: the pills scroll, so a scope's words are never cut short", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    for (const fontScale of [1, env.theme.layout.largeTextFrom]) {
      env.window.fontScale = fontScale;
      const tree = draw(SearchControls, {
        state: initialSearch("all"),
        onTab: () => undefined,
        onSort: () => undefined,
      });
      env.window.fontScale = 1;
      expect({
        kind,
        fontScale,
        line: styleOf(nodes(tree, "View")[0]!).flexDirection,
      }).toEqual({
        kind,
        fontScale,
        line: "row",
      });
      expect(
        nodes(tree, "View").some(
          (node) => node.props.accessibilityLabel === "Search scope",
        ),
      ).toBe(true);
    }
  }
});
