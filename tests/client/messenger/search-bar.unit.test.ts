import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  chatsSearchRoute,
  opensSearch,
} from "../../../packages/client/messenger/src/features/conversation/routes";
import type { SearchItem } from "../../../packages/client/messenger/src/features/search/items";
import type { MemoryResult } from "../../../packages/client/messenger/src/features/memories/results";
import type { SearchRow } from "../../../packages/client/messenger/src/features/search/merge";
import { initialSearch } from "../../../packages/client/messenger/src/features/search/state";
import {
  createElement,
  env,
  mount,
  nodes,
  render,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { chat, message } from "./read-model.support";
// After `ui.support`, before any component: the native menus, the empty state and `Redirect`.
import "./search-native.support";

// Search on Chats and in one chat (ui.md 3.6, 3.7): the platform's own search
// bar in the navigation bar, which activates in place on Chats, and a pushed
// screen with a focused bar for one chat. `useSearch` is replaced by a record of
// what the screens asked of it (its reducer is tested in search-sheet).

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );
await mock.module(
  realpathSync(
    Bun.resolveSync(
      "@shopify/flash-list",
      messenger("src/features/search/components/SearchList.tsx"),
    ),
  ),
  () => ({ FlashList: "FlashList" }),
);

const log: string[] = [];
const asked: { route: Record<string, unknown>; active: boolean }[] = [];
const MEMORY = {
  id: "memory-1",
  text: "Ah Ma's clinic",
  owner: { kind: "own" },
  chat: { chatKey: "c".repeat(64), network: "whatsapp", title: "Tan family" },
  at: "2026-10-12T09:00:00",
  spaceName: null,
  citations: [{ sourceMessageId: "a", sentAt: "2026-10-12T09:03:00" }],
  replacedBy: null,
} as unknown as MemoryResult;
const summary = chat("whatsapp", 1, null);
const ROW: SearchRow = {
  key: "whatsapp:1:5",
  network: "whatsapp",
  match: {
    chatKey: summary.chatKey,
    accountId: summary.accountId,
    conversationId: summary.conversationId,
    title: summary.title,
    event: message(5, { text: "clinic on Saturday" }),
  },
};
const ITEMS: SearchItem[] = [
  { kind: "header", key: "h", title: "Recent searches" },
  {
    kind: "recent",
    key: "recent:clinic",
    text: "clinic",
    first: true,
    last: true,
  },
  { kind: "memory", key: "m", memory: MEMORY, first: true, last: true },
  { kind: "message", key: "message", row: ROW, first: true, last: true },
];
const fakeSearch = (chatName: string | null) => ({
  state: initialSearch("all"),
  chatName,
  items: ITEMS,
  onEndReached: undefined,
  type: (text: string) => log.push(`type ${text}`),
  submit: (text: string) => log.push(`submit ${text}`),
  reset: () => log.push("reset"),
  tab: (tab: string) => log.push(`tab ${tab}`),
  sort: (sort: string) => log.push(`sort ${sort}`),
  viewAll: () => log.push("viewAll"),
  restore: (text: string) => log.push(`restore ${text}`),
  showAllRecents: () => log.push("showAllRecents"),
  note: () => log.push("note"),
});
let chatName: string | null = null;
await mock.module(messenger("src/features/search/use-search.ts"), () => ({
  useSearch: (route: r<Record<string, unknown>>, active = true) => {
    asked.push({ route, active });
    return fakeSearch(chatName);
  },
}));

const load = async (path: string, name: string): Promise<Component> =>
  (
    (await import(messenger(`src/features/${path}`))) as Record<
      string,
      Component
    >
  )[name]!;
const { useChatsSearch } = (await import(
  messenger("src/features/search/use-chats-search.tsx")
)) as {
  useChatsSearch: (open: boolean) => {
    searching: boolean;
    bar: unknown;
    results: unknown;
    focus: () => void;
  };
};
const ChatSearchScreen = await load(
  "search/screens/ChatSearchScreen.tsx",
  "ChatSearchScreen",
);
const SearchRoute = await load("search/screens/SearchRoute.tsx", "SearchRoute");

/** What the native bar can be told to do, as a stand-in the test hands to the bar's ref. */
function nativeBar() {
  return {
    focus: () => log.push("bar focus"),
    blur: () => log.push("bar blur"),
    setText: (text: string) => log.push(`bar text ${text}`),
    clearText: () => undefined,
    cancelSearch: () => undefined,
    toggleCancelButton: () => undefined,
  };
}

/** The search bar a screen declared in its navigation bar. */
const barOf = (tree: unknown): r<Node> => nodes(tree, "Stack.SearchBar")[0]!;
const call = (node: r<Node>, prop: string, ...args: readonly unknown[]) =>
  (node.props[prop] as (...rest: readonly unknown[]) => void)(...args);
const typed = (text: string) => ({ nativeEvent: { text } });

let latest: ReturnType<typeof useChatsSearch> | null = null;
function ChatsHarness(props: r<Record<string, unknown>>) {
  const search = useChatsSearch(props.open === true);
  latest = search;
  return [search.bar, search.searching ? search.results : null];
}

function reset() {
  log.length = 0;
  asked.length = 0;
  chatName = null;
  env.native.routes.length = 0;
  env.native.params = {};
  useThemeKind("ios");
}

test("Chats' search is the native bar with the placeholder Search messages and memories, and reads nothing until it opens", () => {
  reset();
  const chats = mount(ChatsHarness, { open: false });
  expect(barOf(chats.tree).props).toMatchObject({
    placeholder: "Search messages and memories",
    autoCapitalize: "none",
    hideWhenScrolling: false,
  });
  // Chats holds the search state all the time, and asks for nothing while the bar is shut.
  expect(asked.at(-1)).toEqual({
    route: { chatKey: null, network: null, tab: "all" },
    active: false,
  });
  expect(nodes(chats.tree, "FlashList")).toHaveLength(0);
  expect(latest?.searching).toBe(false);
});

test("on iOS the bar activates in place: focusing it shows the results, Cancel starts the search again and brings the chats back", () => {
  reset();
  const chats = mount(ChatsHarness, { open: false });
  call(barOf(chats.tree), "onFocus");
  chats.flush();
  expect(latest?.searching).toBe(true);
  expect(asked.at(-1)?.active).toBe(true);
  expect(nodes(chats.tree, "FlashList")).toHaveLength(1);
  call(barOf(chats.tree), "onCancelButtonPress");
  chats.flush();
  expect(log).toEqual(["reset"]);
  expect(latest?.searching).toBe(false);
  expect(nodes(chats.tree, "FlashList")).toHaveLength(0);
});

test("on Android the search view opens and closes with the bar's own events", () => {
  reset();
  useThemeKind("android");
  const chats = mount(ChatsHarness, { open: false });
  call(barOf(chats.tree), "onOpen");
  chats.flush();
  expect(latest?.searching).toBe(true);
  call(barOf(chats.tree), "onClose");
  chats.flush();
  expect(latest?.searching).toBe(false);
  expect(log).toEqual(["reset"]);
});

test("typing reports the text and the search key submits it; the bar keeps the text", () => {
  reset();
  const chats = mount(ChatsHarness, { open: false });
  call(barOf(chats.tree), "onChangeText", typed("cli"));
  call(barOf(chats.tree), "onSearchButtonPress", typed("clinic"));
  expect(log).toEqual(["type cli", "submit clinic"]);
});

test("a link to /search opens the bar as it appears: the bar is focused the moment it attaches, once", () => {
  reset();
  const chats = mount(ChatsHarness, { open: true });
  const ref = barOf(chats.tree).props.ref as { current: unknown };
  expect(ref.current).toBeNull();
  ref.current = nativeBar();
  expect(log).toEqual(["bar focus"]);
  // The navigator attaches the same bar again when its options change: it is not focused again.
  ref.current = nativeBar();
  expect(log).toEqual(["bar focus"]);
  const shut = mount(ChatsHarness, { open: false });
  (barOf(shut.tree).props.ref as { current: unknown }).current = nativeBar();
  expect(log).toEqual(["bar focus"]);
});

test("Compose opens the search bar and puts the cursor in it", () => {
  reset();
  const chats = mount(ChatsHarness, { open: false });
  (barOf(chats.tree).props.ref as { current: unknown }).current = nativeBar();
  latest?.focus();
  expect(log).toEqual(["bar focus"]);
});

test("choosing a recent search puts its words in the bar and searches them; opening a memory's sources first lets go of the keyboard", () => {
  reset();
  const chats = mount(ChatsHarness, { open: false });
  (barOf(chats.tree).props.ref as { current: unknown }).current = nativeBar();
  call(barOf(chats.tree), "onFocus");
  chats.flush();
  const [list] = nodes(chats.tree, "FlashList");
  const row = (item: r<SearchItem>) =>
    render(
      (list!.props.renderItem as (given: unknown) => unknown)({
        item,
        index: 0,
      }),
    );
  const recent = nodes(row(ITEMS[1]!), "Pressable")[0]!;
  call(recent, "onPress");
  expect(log).toEqual(["bar text clinic", "restore clinic"]);
  log.length = 0;
  const memory = nodes(row(ITEMS[2]!), "Pressable")[0]!;
  call(memory, "onPress");
  expect(log).toEqual(["bar blur"]);
  expect(env.native.routes).toEqual([
    `push /memories/sources {"memoryId":"memory-1"}`,
  ]);
});

test("search in one chat is a pushed screen whose bar names the chat and is focused as it appears", () => {
  reset();
  env.native.params = {
    chatKey: "c".repeat(64),
    network: "whatsapp",
    scope: "memories",
  };
  const unnamed = mount(ChatSearchScreen, {});
  expect(asked.at(-1)).toEqual({
    route: { chatKey: "c".repeat(64), network: "whatsapp", tab: "memories" },
    active: true,
  });
  expect(barOf(unnamed.tree).props).toMatchObject({
    placeholder: "Search this chat",
    autoFocus: true,
  });
  chatName = "Tan family";
  const named = mount(ChatSearchScreen, {});
  expect(barOf(named.tree).props.placeholder).toBe("Search Tan family");
  (barOf(named.tree).props.ref as { current: unknown }).current = nativeBar();
  expect(log).toEqual(["bar focus"]);
  // The scope control and the results are under the bar from the first frame.
  expect(nodes(named.tree, "FlashList")).toHaveLength(1);
});

test("cancelling a search of one chat goes back to the conversation, and a message result returns to its chat", () => {
  reset();
  env.native.params = { chatKey: "c".repeat(64), network: "whatsapp" };
  const screen = mount(ChatSearchScreen, {});
  (barOf(screen.tree).props.ref as { current: unknown }).current = nativeBar();
  log.length = 0;
  call(barOf(screen.tree), "onCancelButtonPress");
  expect(env.native.routes).toEqual(["back"]);
  const [list] = nodes(screen.tree, "FlashList");
  const result = render(
    (list!.props.renderItem as (given: unknown) => unknown)({
      item: ITEMS[3],
      index: 0,
    }),
  );
  call(nodes(result, "Pressable")[0]!, "onPress");
  expect(log).toEqual(["bar blur"]);
  expect(env.native.routes.at(-1)).toBe(
    `dismissTo /chats/[chatKey] ${JSON.stringify({ chatKey: summary.chatKey, network: "whatsapp" })}`,
  );
});

test("a link to /search opens Chats with the search bar open; a chat key makes it the search of that chat", () => {
  reset();
  const everywhere = render(createElement(SearchRoute, {}));
  expect(nodes(everywhere, "Redirect")[0]?.props.href).toEqual(
    chatsSearchRoute(),
  );
  // Chats reads that param to open its bar, and no other value.
  expect(opensSearch(chatsSearchRoute().params.search)).toBe(true);
  expect(opensSearch("0")).toBe(false);
  expect(opensSearch(undefined)).toBe(false);
  expect(opensSearch(["1"])).toBe(false);
  env.native.params = { chatKey: "c".repeat(64), network: "whatsapp" };
  const one = render(createElement(SearchRoute, {}));
  expect(nodes(one, "Redirect")).toHaveLength(0);
  expect(nodes(one, "Stack.SearchBar")).toHaveLength(1);
});
