import { expect, mock, test } from "bun:test";
import { addListener, transitions } from "./navigation.support";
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
import "./ui-list.support";
import { searchGlass } from "./ui-native.support";
import "./chat-photo.support";

// Search on Chats and in one chat (ui.md 3.6, 3.7): the kit's search field
// under the Chats title, which activates in place (its look and its own
// events are the kit's tests), and a pushed screen with a focused native bar
// for one chat. `useSearch` is replaced by a record of
// what the screens asked of it (its reducer is tested in search-sheet).

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );

// The router as ui.support records it, with what Search also asks of it: `dismissTo` and `Redirect`.
const href = (target: unknown): string =>
  typeof target === "string"
    ? target
    : `${String((target as { pathname: string }).pathname)} ${JSON.stringify((target as { params?: unknown }).params ?? {})}`;
const part = (type: string) => (props: r<Record<string, unknown>>) => ({
  type,
  props,
});
await mock.module(
  realpathSync(
    Bun.resolveSync(
      "expo-router",
      messenger("src/features/search/use-search.ts"),
    ),
  ),
  () => ({
    Stack: Object.assign(part("Stack"), {
      Screen: part("Stack.Screen"),
      Title: part("Stack.Title"),
      SearchBar: part("Stack.SearchBar"),
      Toolbar: Object.assign(part("Stack.Toolbar"), {
        Button: part("Stack.Toolbar.Button"),
        Menu: part("Stack.Toolbar.Menu"),
        MenuAction: part("Stack.Toolbar.MenuAction"),
        View: part("Stack.Toolbar.View"),
        Badge: part("Stack.Toolbar.Badge"),
        Spacer: part("Stack.Toolbar.Spacer"),
      }),
    }),
    Redirect: part("Redirect"),
    // The navigator's theme, as ui.support stands it in: the kit's shell stacks (ShellStack, FlowStack) read it.
    ThemeProvider: (props: r<{ children?: unknown }>) => props.children,
    DarkTheme: { dark: true },
    DefaultTheme: { dark: false },
    // The kit's focus hooks (an action area's snackbar lift, a selection bar's takeover): the screen under test is the one on top.
    useFocusEffect: () => undefined,
    useIsFocused: () => true,
    useRouter: () => ({
      push: (target: unknown) => env.native.routes.push(`push ${href(target)}`),
      back: () => env.native.routes.push("back"),
      dismissTo: (target: unknown) =>
        env.native.routes.push(`dismissTo ${href(target)}`),
    }),
    useLocalSearchParams: () => env.native.params,
    useNavigation: () => ({
      getState: () => ({ index: 1 }),
      canGoBack: () => true,
      addListener,
    }),
  }),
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
    segment: { index: 0, count: 1 },
  },
  {
    kind: "memory",
    key: "m",
    memory: MEMORY,
    first: true,
    last: true,
    segment: { index: 0, count: 1 },
  },
  {
    kind: "message",
    key: "message",
    row: ROW,
    first: true,
    last: true,
    segment: { index: 0, count: 1 },
  },
];
/** What the search's field shows: the draft the fake search holds. */
let draft = "";
const fakeSearch = (chatName: string | null) => ({
  state: { ...initialSearch("all"), draft },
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
// Chats' search takes only the field's handle from the kit's front door; the kit's views (and their natives,
// which this file's stand-ins do not hold) are tested with the kit.
const searchHandle = (await import(
  messenger("src/ui/fields/searchHandle.ts")
)) as Record<string, unknown>;
const { attachSearch } = searchHandle as {
  attachSearch: (
    handle: never,
    commands: r<{ focus: () => void; blur: () => void }> | null,
  ) => void;
};
const { useChatsSearch } = (await import(
  messenger("src/features/search/use-chats-search.tsx")
)) as {
  useChatsSearch: (open: boolean) => {
    field: Record<string, unknown>;
    results: unknown;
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
/** Chats' search: the results while search is active (the kit's field is tested with the kit). */
function ChatsHarness(props: r<Record<string, unknown>>) {
  const search = useChatsSearch(props.open === true);
  latest = search;
  return asked.at(-1)?.active === true ? search.results : null;
}

function reset() {
  log.length = 0;
  asked.length = 0;
  chatName = null;
  env.native.routes.length = 0;
  env.native.params = {};
  useThemeKind("ios");
}

/** What the kit's field does with the screen's handle, as a stand-in the test attaches to it. */
function attachField(field: r<Record<string, unknown>>) {
  attachSearch(field.handle as never, {
    focus: () => log.push("field focus"),
    blur: () => log.push("field blur"),
  });
}
const callField = (name: string, ...args: readonly unknown[]) =>
  (latest!.field[name] as (...rest: readonly unknown[]) => void)(...args);

test("Chats' search is the kit's field with the placeholder Search messages and memories, and reads nothing until it starts", () => {
  reset();
  const chats = mount(ChatsHarness, { open: false });
  expect(latest?.field).toMatchObject({
    placeholder: "Search messages and memories",
    value: "",
  });
  // Chats holds the search state all the time, and asks for nothing while search is shut.
  expect(asked.at(-1)).toEqual({
    route: { chatKey: null, network: null, tab: "all" },
    active: false,
  });
  expect(nodes(chats.tree, "FlashList")).toHaveLength(0);
});

test("search starts in place: the field's start shows the results, Cancel starts the search again and brings the chats back", () => {
  reset();
  const chats = mount(ChatsHarness, { open: false });
  callField("onActiveChange", true);
  chats.flush();
  expect(asked.at(-1)?.active).toBe(true);
  expect(nodes(chats.tree, "FlashList")).toHaveLength(1);
  callField("onCancel");
  callField("onActiveChange", false);
  chats.flush();
  expect(log).toEqual(["reset"]);
  expect(asked.at(-1)?.active).toBe(false);
  expect(nodes(chats.tree, "FlashList")).toHaveLength(0);
});

test("typing reports the text and the search key submits what the field shows", () => {
  reset();
  draft = "clinic";
  mount(ChatsHarness, { open: false });
  expect(latest?.field.value).toBe("clinic");
  callField("onChange", "cli");
  callField("onSubmit");
  expect(log).toEqual(["type cli", "submit clinic"]);
  draft = "";
});

test("a link to /search starts search as it appears: the field is focused the moment it attaches, and again once the screen is on screen", () => {
  reset();
  transitions.clear();
  const chats = mount(ChatsHarness, { open: true });
  chats.flush();
  expect(log).toEqual([]);
  attachField(latest!.field);
  expect(log).toEqual(["field focus"]);
  // The field attaches again when it is drawn again: it is not focused again.
  attachField(latest!.field);
  expect(log).toEqual(["field focus"]);
  // iOS's bar search takes the focus only once the screen is on screen: the push's end asks again, a pop's does not.
  const ended = transitions.get("transitionEnd");
  ended?.({ data: { closing: false } });
  expect(log).toEqual(["field focus", "field focus"]);
  ended?.({ data: { closing: true } });
  expect(log).toEqual(["field focus", "field focus"]);
  transitions.clear();
  const shut = mount(ChatsHarness, { open: false });
  shut.flush();
  attachField(latest!.field);
  expect(log).toEqual(["field focus", "field focus"]);
  expect(transitions.size).toBe(0);
});

test("the bar's glass is asked for again as the page moves: a transition starting or ending, or the screen taking focus (the field fell back to the flat fill on the swipe back, W5-home)", async () => {
  reset();
  transitions.clear();
  env.native.params = {
    chatKey: "c".repeat(64),
    network: "whatsapp",
    scope: "memories",
  };
  const screen = mount(ChatSearchScreen, {});
  screen.flush();
  (barOf(screen.tree).props.ref as { current: unknown }).current = nativeBar();
  await Bun.sleep(5);
  for (const type of ["transitionStart", "transitionEnd", "focus"]) {
    const before = searchGlass.asked;
    transitions.get(type)?.({ data: { closing: false } });
    await Bun.sleep(5);
    expect(searchGlass.asked).toBeGreaterThan(before);
  }
  // Gone with the screen: no listener is left for a page that no longer exists.
  screen.unmount();
  expect(transitions.has("transitionStart")).toBe(false);
  expect(transitions.has("focus")).toBe(false);
});

test("choosing a recent search searches its words, which the field shows; opening a memory's sources first lets go of the keyboard", () => {
  reset();
  const chats = mount(ChatsHarness, { open: false });
  attachField(latest!.field);
  callField("onActiveChange", true);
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
  expect(log).toEqual(["restore clinic"]);
  log.length = 0;
  const memory = nodes(row(ITEMS[2]!), "Pressable")[0]!;
  call(memory, "onPress");
  expect(log).toEqual(["field blur"]);
  expect(env.native.routes).toEqual([
    `push /memories/sources {"memoryId":"memory-1"}`,
  ]);
});

test("search in one chat is a pushed screen with the kit's search field, which names the chat and is focused as it appears", async () => {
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
  // The same field as Chats' (§0 R-6): the bar's stacked search on iOS.
  expect(barOf(unnamed.tree).props).toMatchObject({
    placeholder: "Search this chat",
    placement: "stacked",
  });
  chatName = "Tan family";
  const named = mount(ChatSearchScreen, {});
  named.flush();
  expect(barOf(named.tree).props.placeholder).toBe("Search Tan family");
  const glassBefore = searchGlass.asked;
  (barOf(named.tree).props.ref as { current: unknown }).current = nativeBar();
  expect(log).toEqual(["bar focus"]);
  // The bar's field is given the system glass once the bar is registered (the app's own iOS module, UL-72).
  await Bun.sleep(5);
  expect(searchGlass.asked).toBeGreaterThan(glassBefore);
  // Focused, search is active: the scope control and the results take the page.
  call(barOf(named.tree), "onFocus");
  named.flush();
  expect(nodes(named.tree, "FlashList").length).toBeGreaterThan(0);
  // The scope is the filter pills over the results (§0 R-7, AD0-39).
  expect(
    nodes(named.tree, "View").filter(
      (node) => node.props.accessibilityLabel === "Search scope",
    ),
  ).toHaveLength(1);
});

test("search in one chat opens on its results (the scopes, the hint, the newest memories), not on a blank page, before the field is active (AD1-27)", () => {
  reset();
  env.native.params = { chatKey: "c".repeat(64), network: "whatsapp" };
  const screen = mount(ChatSearchScreen, {});
  screen.flush();
  // No focus event yet: iOS's own field activates only once it is on screen.
  expect(nodes(screen.tree, "FlashList").length).toBeGreaterThan(0);
  expect(
    nodes(screen.tree, "View").filter(
      (node) => node.props.accessibilityLabel === "Search scope",
    ),
  ).toHaveLength(1);
});

test("cancelling a search of one chat goes back to the conversation, and a message result returns to its chat", () => {
  reset();
  env.native.params = { chatKey: "c".repeat(64), network: "whatsapp" };
  const screen = mount(ChatSearchScreen, {});
  screen.flush();
  (barOf(screen.tree).props.ref as { current: unknown }).current = nativeBar();
  call(barOf(screen.tree), "onFocus");
  screen.flush();
  log.length = 0;
  const lists = nodes(screen.tree, "FlashList");
  const list = lists.find((one) =>
    (one.props.data as readonly unknown[]).includes(ITEMS[3]),
  );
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
  call(barOf(screen.tree), "onCancelButtonPress");
  expect(env.native.routes.at(-1)).toBe("back");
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
