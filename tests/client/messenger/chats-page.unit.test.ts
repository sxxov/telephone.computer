import { expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { mergeChats } from "../../../packages/client/messenger/src/features/chats/merge";
import type { ChatListRow } from "../../../packages/client/messenger/src/features/chats/merge";
import { nameOfEmail } from "../../../packages/client/messenger/src/features/chats/identity";
import {
  chatTabs,
  spacesDrawn,
  viewOfTab,
} from "../../../packages/client/messenger/src/features/chats/tabs";
import type { ChatSummary } from "@common/contracts/native/read-model";
import {
  accessibilityLabelOf,
  createElement,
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
  type ThemeKind,
} from "./ui.support";
import "./ui-list.support";
import { chat, connection } from "./read-model.support";

// The Chats page on the kit (UL-20, ui.md 3.1 and 3.12): which kit parts it
// composes, with which data, and what each control does. The kit's own
// contract tests pin how those parts look.

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );
const photoErrors: string[] = [];
await mock.module(messenger("src/features/media/api.ts"), () => ({
  useMediaImage: (_connection: unknown, handle: string | null) => ({
    // A handle "wait-…" is a photo whose read has not answered.
    state: { kind: handle?.startsWith("wait-") ? "waiting" : "missing" },
    uri:
      handle === null || handle.startsWith("wait-")
        ? null
        : `file:///avatars/${handle}.jpg`,
    drawn: false,
    attempt: 0,
    onLoad: () => undefined,
    onError: () => photoErrors.push(String(handle)),
  }),
}));

const ChatsPage = await loadSource(
  "features/chats/components/ChatsPage.tsx",
  "ChatsPage",
);
const ChatsNotices = await loadSource(
  "features/chats/components/ChatsNotices.tsx",
  "ChatsNotices",
);

import { waitingOf } from "../../../packages/client/messenger/src/features/chats/waiting-state";

const noop = () => undefined;
const group = (groupId: string, name: string) => ({
  groupId,
  name,
  status: "active" as const,
  role: "owner" as const,
  accessEpoch: 1,
});
const NOW = Date.parse("2026-10-12T12:00:00Z");

/** Chat list rows for these summaries, newest first, on one WhatsApp account. */
function rowsOf(chats: readonly r<ChatSummary>[]): readonly ChatListRow[] {
  const whatsapp = { version: 1 as const, ...connection("whatsapp") };
  return mergeChats([{ connection: whatsapp, chats, more: false }])
    .rows as readonly ChatListRow[];
}

const ROWS = rowsOf([
  { ...chat("whatsapp", 1, 30), title: "Mum", unreadCount: 2 },
  {
    ...chat("whatsapp", 2, 20),
    title: "Tan family",
    kind: "group",
    lastSender: "Wei Jie",
  },
]);

/** The page's props, with what its controls did in `log`. */
function pageProps(
  log: wr<string[]>,
  overrides: r<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    account: { name: nameOfEmail("aisha.rahman@example.com") },
    spaces: chatTabs(
      9,
      [group("g-family", "Family"), group("g-work", "Work")],
      {
        "g-family": 7,
        "g-work": 1,
      },
    ),
    selected: "all",
    onSelect: (key: string) => log.push(`select ${key}`),
    onNewSpace: () => log.push("new space"),
    onSettings: () => log.push("settings"),
    search: {
      value: "",
      onChange: (query: string) => log.push(`query ${query}`),
      placeholder: "Search messages and memories",
      onActiveChange: (active: boolean) => log.push(`active ${active}`),
    },
    results: createElement("View", { testID: "results" }),
    notices: createElement("View", { testID: "notices" }),
    spacesKnown: true,
    rows: ROWS,
    now: NOW,
    list: {
      reading: null,
      settling: false,
      hasMore: false,
      loadingMore: false,
      empty: "No chats on this phone yet.",
      onRetry: () => log.push("retry"),
      onLoadMore: () => log.push("more"),
    },
    onOpen: (row: r<ChatListRow>) => log.push(`open ${row.summary.title}`),
    onScrollingChange: (moving: boolean) => log.push(`scrolling ${moving}`),
    ...overrides,
  };
}

function onPlatform(kind: ThemeKind) {
  useThemeKind(kind);
  env.system.os = kind.startsWith("android") ? "android" : "ios";
}

function page(kind: ThemeKind, overrides: r<Record<string, unknown>> = {}) {
  onPlatform(kind);
  const log: string[] = [];
  const mounted = mount(ChatsPage, pageProps(log, overrides));
  return { mounted, log, tree: () => mounted.tree };
}

/** The bar items declared on one side of the native bar. */
function toolbar(tree: unknown, placement: "left" | "right"): Node {
  const found = nodes(tree, "Stack.Toolbar").find(
    (node: r<Node>) => node.props.placement === placement,
  );
  if (found === undefined) throw new Error(`No ${placement} toolbar`);
  return found;
}

/** The buttons declared at the bar's trailing side (none when the bar declares no trailing toolbar). */
function trailingButtons(tree: unknown): Node[] {
  const right = nodes(tree, "Stack.Toolbar").find(
    (node: r<Node>) => node.props.placement === "right",
  );
  return right === undefined ? [] : nodes(right, "Stack.Toolbar.Button");
}

/** Every accessibility label the page's bar declares on its buttons. */
function accessibilityLabelsOf(tree: unknown): string[] {
  return nodes(tree, "Stack.Toolbar.Button").map((node: r<Node>) =>
    String(node.props.accessibilityLabel ?? ""),
  );
}

/** The options the page gave its route, merged in the order it declared them. */
function barOf(tree: unknown): Record<string, unknown> {
  return Object.assign(
    {},
    ...nodes(tree, "Stack.Screen").map(
      (node: r<Node>) => node.props.options as Record<string, unknown>,
    ),
  ) as Record<string, unknown>;
}

/** Android's pills: each pill-shaped filter chip's spoken name, in order. */
function chipNames(tree: unknown): string[] {
  return nodes(tree, "ChipView").map((node: r<Node>) =>
    String(node.props.description ?? ""),
  );
}

/** iOS's pills: each pill's spoken name, in order (they are drawn in one SwiftUI host). */
function pillNames(tree: unknown): string[] {
  return everyNode(tree)
    .filter((node: r<Node>) => node.props.modifiers !== undefined)
    .flatMap((node: r<Node>) =>
      (node.props.modifiers as readonly { $type?: string; label?: string }[])
        .filter((modifier) => modifier.$type === "accessibilityLabel")
        .map((modifier) => String(modifier.label ?? "")),
    );
}

test("the bar has the person's avatar, which opens Settings, and nothing at its trailing side; while the account is unread the avatar is its empty plate", () => {
  for (const kind of ["ios", "android"] as const) {
    const { tree, log } = page(kind);
    const left = toolbar(tree(), "left");
    expect(nodes(left, "Stack.Toolbar.View")).toHaveLength(1);
    expect(text(left)).toBe("AR");
    (pressable(left, "Settings").props.onPress as () => void)();
    expect(log).toEqual(["settings"]);
  }
  // The owner removed the top-right Compose button (the 2026-10-29 walkthrough): the bar has no trailing button on either platform.
  expect(trailingButtons(page("ios").tree())).toEqual([]);
  // While the account is unread (or signed out) the bar draws the avatar's empty plate at its final size: never the bare person symbol.
  const unread = page("ios", { account: null }).tree();
  expect(nodes(toolbar(unread, "left"), "Stack.Toolbar.View")).toHaveLength(1);
  expect(nodes(toolbar(unread, "left"), "Stack.Toolbar.Button")).toHaveLength(
    0,
  );
  expect(text(toolbar(unread, "left"))).toBe("");
  expect(pressable(toolbar(unread, "left"), "Settings")).toBeDefined();
  // While the account is still read the button is the avatar's plate, empty, never the person glyph that becomes it (T13).
  for (const kind of ["ios", "android"] as const) {
    const reading = page(kind, { account: { name: "" } }).tree();
    const left = toolbar(reading, "left");
    expect(nodes(left, "Stack.Toolbar.View")).toHaveLength(1);
    expect(nodes(left, "Stack.Toolbar.Button")).toHaveLength(0);
    expect(text(left)).toBe("");
    expect(symbols(left, "person")).toHaveLength(0);
  }
  expect(nameOfEmail("sam_lee+work@example.com")).toBe("sam lee work");
  expect(nameOfEmail("@example.com")).toBe("@example.com");
  env.system.os = "ios";
});

test("on Android the app bar has no trailing action either: no Compose, whatever the symbol's state", async () => {
  const { mounted } = page("android");
  try {
    mounted.flush();
    await new Promise<void>((done) => setTimeout(done, 0));
    mounted.flush();
    expect(trailingButtons(mounted.tree)).toEqual([]);
    expect(accessibilityLabelsOf(mounted.tree)).not.toContain("Compose");
    mounted.unmount();
  } finally {
    env.system.os = "ios";
  }
});

test("iOS: the system's large title Chats with its search stacked under it, then the Space pills with New Space last", () => {
  const { tree } = page("ios");
  expect(barOf(tree())).toMatchObject({
    title: "Chats",
    headerLargeTitleEnabled: true,
  });
  const [search] = nodes(tree(), "Stack.SearchBar");
  expect(search?.props).toMatchObject({
    placeholder: "Search messages and memories",
    placement: "stacked",
  });
  expect(pillNames(tree())).toEqual([
    "All, 9 unread",
    "Family, 7 unread",
    "Work, 1 unread",
    "New Space",
  ]);
});

test("Android: the large title, the 48 dp search field and the pills on the page tone, with no search icon in the toolbar (R3-17)", () => {
  const { tree } = page("android");
  expect(barOf(tree())).toMatchObject({ title: "Chats", headerTitle: "" });
  expect(nodes(tree(), "Stack.SearchBar")).toHaveLength(0);
  const words = everyNode(tree()).map(text);
  expect(words).toContain("Chats");
  const [field] = nodes(tree(), "SearchFieldView");
  expect(field?.props.placeholder).toBe("Search messages and memories");
  // The pills are the module's pill-shaped chips, each with its count in a slot of its own (AD0-38) and said as unread.
  expect(chipNames(tree())).toEqual([
    "All, 9 unread",
    "Family, 7 unread",
    "Work, 1 unread",
  ]);
  expect(
    nodes(tree(), "ChipView").map((node) => [
      node.props.label,
      node.props.count,
    ]),
  ).toEqual([
    ["All", "9"],
    ["Family", "7"],
    ["Work", "1"],
  ]);
  env.system.os = "ios";
});

test("Android keeps the chats' rounded container: the rows sit in one raised surface with the sheet corners under the page-tone header", () => {
  const { tree } = page("android");
  const theme = env.theme;
  const container = everyNode(tree()).find(
    (node: r<Node>) =>
      styleOf(node).borderTopLeftRadius === theme.radius.sheet &&
      nodes(node, "FlashList").length === 1,
  );
  expect(container).toBeDefined();
  expect(styleOf(container!).backgroundColor).toBe(
    theme.color.surface.screen.raised,
  );
  expect(barOf(tree()).contentStyle).toEqual({
    backgroundColor: theme.color.surface.screen.base,
  });
  env.system.os = "ios";
});

/** An iOS SwiftUI button named by its accessibility label modifier. */
function pressableByModifier(tree: unknown, label: string): Node {
  const found = everyNode(tree).find(
    (node: r<Node>) =>
      typeof node.props.onPress === "function" &&
      (
        (node.props.modifiers ?? []) as readonly {
          $type?: string;
          label?: string;
        }[]
      ).some(
        (modifier) =>
          modifier.$type === "accessibilityLabel" && modifier.label === label,
      ),
  );
  if (found === undefined) throw new Error(`No button ${label}`);
  return found;
}

test("a pill switches the Space and New Space opens the flow; the counts cap at 99+ and a Space still being read shows none", () => {
  const { tree, log } = page("android");
  const family = nodes(tree(), "ChipView").find(
    (node: r<Node>) => node.props.label === "Family",
  );
  (family?.props.onChipPress as () => void)();
  expect(log).toEqual(["select group:g-family"]);
  const busy = chatTabs(120, [group("g-family", "Family")], {
    "g-family": null,
  });
  expect(busy).toEqual([
    { key: "all", label: "All", count: 120 },
    { key: "group:g-family", label: "Family" },
  ]);
  onPlatform("ios");
  const capped = draw(ChatsPage, pageProps([], { spaces: busy }));
  expect(pillNames(capped)).toEqual(["All, 99+ unread", "Family", "New Space"]);
  (pressableByModifier(capped, "New Space").props.onPress as () => void)();
  env.system.os = "ios";
});

test("until the Spaces are known the bar is All alone, and the Spaces and New Space then arrive together, so nothing drawn slides (C146)", () => {
  onPlatform("ios");
  const tabs = chatTabs(5, [group("g-family", "Family")], {});
  const waiting = draw(
    ChatsPage,
    pageProps([], { spaces: tabs, spacesKnown: false }),
  );
  expect(pillNames(waiting)).toEqual(["All, 5 unread"]);
  const known = draw(ChatsPage, pageProps([], { spaces: tabs }));
  expect(pillNames(known)).toEqual(["All, 5 unread", "Family", "New Space"]);
  env.system.os = "ios";
});

test("with no record the Space pills wait for their counts and arrive once with New Space; held or final counts draw them at once (LAUNCH-2)", () => {
  const twin = [group("g-a", "Falcon team"), group("g-b", "Falcon team")];
  // The Spaces are read but their counts are not: the bar stays All alone.
  const waiting = chatTabs(15, twin, {});
  expect(spacesDrawn({ known: true, settled: false, tabs: waiting })).toBe(
    false,
  );
  // One count in, one not: still waiting, so the pills never arrive and then widen.
  const half = chatTabs(15, twin, { "g-a": 15 });
  expect(spacesDrawn({ known: true, settled: false, tabs: half })).toBe(false);
  // Every Space has its count (held from the last run, or read): drawn together.
  const held = chatTabs(15, twin, { "g-a": 15, "g-b": 3 });
  expect(spacesDrawn({ known: true, settled: false, tabs: held })).toBe(true);
  // Counts final but one never came (a Space with no count): drawn, never held for good.
  expect(spacesDrawn({ known: true, settled: true, tabs: half })).toBe(true);
  // The Spaces themselves are not known yet: nothing is drawn.
  expect(spacesDrawn({ known: false, settled: true, tabs: held })).toBe(false);
});

test("two Spaces with the same name are two pills, each with its own key and count, and each selects its own Space", () => {
  // The seeded account has two Spaces called "Falcon team": the pill bar tells them apart by their ids, never by name.
  const twin = [
    group("g-falcon-a", "Falcon team"),
    group("g-falcon-b", "Falcon team"),
  ];
  const tabs = chatTabs(15, twin, { "g-falcon-a": 15, "g-falcon-b": 3 });
  expect(tabs).toEqual([
    { key: "all", label: "All", count: 15 },
    { key: "group:g-falcon-a", label: "Falcon team", count: 15 },
    { key: "group:g-falcon-b", label: "Falcon team", count: 3 },
  ]);
  expect(new Set(tabs.map((tab) => tab.key)).size).toBe(3);
  expect(viewOfTab("group:g-falcon-b")).toEqual({
    kind: "paid",
    groupId: "g-falcon-b",
  });
  onPlatform("ios");
  const log: string[] = [];
  const drawn = draw(ChatsPage, pageProps(log, { spaces: tabs }));
  expect(pillNames(drawn)).toEqual([
    "All, 15 unread",
    "Falcon team, 15 unread",
    "Falcon team, 3 unread",
    "New Space",
  ]);
  env.system.os = "ios";
});

test("each chat is a kit chat row: its name, preview, time, unread count and network, a group's after its sender; a row opens its chat", () => {
  const { tree, log } = page("ios");
  const [list] = nodes(tree(), "FlashList");
  expect(list?.props.data).toEqual(ROWS);
  const mum = pressable(tree(), accessibilityLabelOf(rowNamed(tree(), "Mum"))!);
  expect(mum.props.accessibilityLabel).toBe(
    `Mum, WhatsApp, 2 unread, ${ROWS[0]!.summary.lastEvent!.text}, ${text(rowTime(tree(), "Mum"))}`,
  );
  expect(text(rowNamed(tree(), "Tan family"))).toContain("Wei Jie: ");
  (mum.props.onPress as () => void)();
  expect(log).toEqual(["open Mum"]);
});

/** The pressable row whose label starts with this name. */
function rowNamed(tree: unknown, name: string): Node {
  const found = nodes(tree, "Pressable").find((node: r<Node>) =>
    (accessibilityLabelOf(node) ?? "").startsWith(`${name},`),
  );
  if (found === undefined) throw new Error(`No row ${name}`);
  return found;
}

/** The time on a row's title line: its last caption text. */
function rowTime(tree: unknown, name: string): Node {
  const texts = nodes(rowNamed(tree, name), "Text");
  return texts.find(
    (node: r<Node>) =>
      /\d\d:\d\d|Yesterday|\d/.test(text(node)) && text(node).length <= 9,
  )!;
}

test("a chat whose photo has not been read draws an empty plate, never its initials first; a chat with no photo draws its initials (T13)", () => {
  const rows = rowsOf([
    { ...chat("whatsapp", 1, 30), title: "Mum", avatar: "wait-1" },
    { ...chat("whatsapp", 2, 20), title: "Badminton Club", avatar: null },
  ]);
  for (const kind of ["ios", "android"] as const) {
    const { tree } = page(kind, { rows });
    const initials = (name: string) =>
      nodes(rowNamed(tree(), name), "Text").map((node: r<Node>) => text(node));
    // Mum's photo is on its way: the plate has no "M"; Badminton Club has none to wait for: its "BC" is there at once.
    expect(initials("Mum")).not.toContain("M");
    expect(initials("Badminton Club")).toContain("BC");
  }
});

test("a chat's photo is read for its avatar, and one that fails to draw is read again", () => {
  const withPhoto = rowsOf([{ ...chat("whatsapp", 3, 10), avatar: "photo-3" }]);
  const { tree } = page("ios", { rows: withPhoto });
  const [image] = nodes(tree(), "Image");
  expect(image?.props.source).toEqual({
    uri: "file:///avatars/photo-3.jpg",
  });
  photoErrors.length = 0;
  (image?.props.onError as () => void)();
  expect(photoErrors).toEqual(["photo-3"]);
});

test("while search is active its results take the chats' place: on Android no pills, notices or rows and the toolbar gives way to the field; on iOS the rows, notices and pills stay under the results, which fade in over them (W5-home)", () => {
  for (const kind of ["ios", "android"] as const) {
    const { mounted, tree, log } = page(kind);
    expect(
      nodes(tree(), "View").some((node) => node.props.testID === "notices"),
    ).toBe(true);
    const pillsBefore = pillNames(tree());
    if (kind === "ios") {
      (nodes(tree(), "Stack.SearchBar")[0]!.props.onFocus as () => void)();
    } else {
      const field = everyNode(tree()).find(
        (node: r<Node>) => typeof node.props.onTouchStart === "function",
      );
      (field!.props.onTouchStart as () => void)();
    }
    mounted.flush();
    expect(log).toEqual(["active true"]);
    const ids = everyNode(tree()).map((node: r<Node>) => node.props.testID);
    expect(ids).toContain("results");
    if (kind === "android") {
      expect(ids).not.toContain("notices");
      expect(nodes(tree(), "FlashList")).toHaveLength(0);
      expect(pillNames(tree())).toEqual([]);
      expect(barOf(tree()).headerShown).toBe(false);
    } else {
      // Nothing under the results moves: the same rows, notices and pills, so the fade covers a page that did not jump.
      expect(ids).toContain("notices");
      expect(nodes(tree(), "FlashList")).toHaveLength(1);
      expect(pillNames(tree())).toEqual(pillsBefore);
    }
  }
  env.system.os = "ios";
});

test("with search shut the page is the chats, the notices above them, and the results are not drawn", () => {
  const { tree } = page("ios");
  const ids = everyNode(tree()).map((node: r<Node>) => node.props.testID);
  expect(ids).toContain("notices");
  expect(ids).not.toContain("results");
  expect(nodes(tree(), "FlashList")).toHaveLength(1);
});

test("the list reads the next page at its end, offers More chats for assistive technology, and says when it loads more", () => {
  const more = { reading: null, hasMore: true, loadingMore: false };
  const { tree, log } = page("ios", {
    list: {
      ...(pageProps([]).list as object),
      ...more,
      onLoadMore: () => log.push("more"),
    },
  });
  const [list] = nodes(tree(), "FlashList");
  (list?.props.onEndReached as () => void)();
  (pressable(tree(), "More chats").props.onPress as () => void)();
  expect(log).toEqual(["more", "more"]);
  const loading = draw(
    ChatsPage,
    pageProps([], {
      list: {
        ...(pageProps([]).list as object),
        hasMore: true,
        loadingMore: true,
      },
    }),
  );
  expect(nodes(loading, "FlashList")[0]?.props.onEndReached).toBeUndefined();
  expect(everyNode(loading).map(accessibilityLabelOf)).toContain(
    "Loading more chats…",
  );
});

test("with no rows the list shows placeholder rows while chats are still read, offers Try again past the budget, and otherwise says what is empty", () => {
  const list = pageProps([]).list as Record<string, unknown>;
  const words = (overrides: r<Record<string, unknown>>) =>
    everyNode(
      draw(
        ChatsPage,
        pageProps([], { rows: [], list: { ...list, ...overrides } }),
      ),
    )
      .map((node: r<Node>) => accessibilityLabelOf(node) ?? text(node))
      .join("|");
  onPlatform("ios");
  // While chats are read the list is placeholder rows under one shimmer region, never a line of words the rows replace.
  for (const state of [{ reading: "reading" }, { hasMore: true }]) {
    expect(words(state)).toContain("Loading chats");
    expect(words(state)).not.toContain("Reading chats…");
    expect(words(state)).not.toContain("More chats");
    expect(words(state)).not.toContain("No chats on this phone yet.");
  }
  expect(words({})).toContain("No chats on this phone yet.");
  const log: string[] = [];
  const overdue = draw(
    ChatsPage,
    pageProps(log, {
      rows: [],
      list: { ...list, reading: "overdue", onRetry: () => log.push("retry") },
    }),
  );
  expect(everyNode(overdue).map(text).join("|")).toContain(
    "taking longer than it should",
  );
  (pressable(overdue, "Try again").props.onPress as () => void)();
  expect(log).toEqual(["retry"]);
  const unlinked = draw(
    ChatsPage,
    pageProps(log, { rows: [], onLink: () => log.push("link") }),
  );
  (pressable(unlinked, "Link a chat app").props.onPress as () => void)();
  expect(log).toEqual(["retry", "link"]);
});

test("rows kept from the last run are drawn while the phone's read is out: real rows in the first frame, no placeholders, and a tap opens the chat", () => {
  // The two chats the last run drew, as the phone kept them.
  const held = [
    { chatKey: "k1", title: "Mum", unread: 2, kind: "person", avatar: null },
    {
      chatKey: "k2",
      title: "Tan family",
      unread: 0,
      kind: "group",
      avatar: "p",
    },
  ].map((row) => ({
    ...row,
    held: true,
    network: "whatsapp",
    preview: "See you at six",
  }));
  const list = pageProps([]).list as Record<string, unknown>;
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const log: string[] = [];
    const tree = draw(
      ChatsPage,
      pageProps(log, {
        rows: held,
        list: { ...list, reading: "reading", settling: true },
        onOpen: (row: r<{ chatKey: string }>) =>
          log.push(`open ${row.chatKey}`),
      }),
    );
    const data = nodes(tree, "FlashList")[0]?.props.data as readonly unknown[];
    expect(data).toBe(held);
    expect(everyNode(tree).map(accessibilityLabelOf)).not.toContain(
      "Loading chats",
    );
    const items = nodes(tree, "FlashList")[0]?.props as {
      renderItem: (info: r<{ item: unknown }>) => unknown;
    };
    // The first row is the Mum chat as the last run drew it: its name, its count, its preview.
    const first = draw(() => items.renderItem({ item: held[0] }) as never, {});
    expect(
      everyNode(first)
        .map((node: r<Node>) => text(node))
        .join("|"),
    ).toContain("Mum");
  }
});

test("a list the phone read before draws as many placeholders as it had rows, a list never read fills the page", () => {
  const list = pageProps([]).list as Record<string, unknown>;
  const count = (overrides: r<Record<string, unknown>>) =>
    everyNode(
      draw(
        ChatsPage,
        pageProps([], {
          rows: [],
          list: { ...list, reading: "reading", ...overrides },
        }),
      ),
    ).filter(
      (node: r<Node>) =>
        // A placeholder row is the chat row's own least height (76 on iOS).
        node.type === "View" && styleOf(node).minHeight === 76,
    ).length;
  onPlatform("ios");
  const never = count({});
  expect(never).toBeGreaterThan(count({ skeletonRows: 3 }));
  expect(count({ skeletonRows: 3 }) * 2).toBe(count({ skeletonRows: 6 }));
  expect(count({ skeletonRows: 3 })).toBeGreaterThan(0);
});

test("while the connections open or a Space's chats are checked the list is placeholder rows, never the empty state, and the empty state comes once the answer is empty (OWN-6)", () => {
  const list = pageProps([]).list as Record<string, unknown>;
  const words = (overrides: r<Record<string, unknown>>) =>
    everyNode(
      draw(
        ChatsPage,
        pageProps([], { rows: [], list: { ...list, ...overrides } }),
      ),
    )
      .map((node: r<Node>) => accessibilityLabelOf(node) ?? text(node))
      .join("|");
  onPlatform("ios");
  // A cold start: no account is read yet, so nothing is being read and nothing is linked either, and the first frames
  // used to say "No chats on this phone yet." before the rows came.
  expect(words({ settling: true })).toContain("Loading chats");
  expect(words({ settling: true })).not.toContain(
    "No chats on this phone yet.",
  );
  expect(words({ settling: false })).toContain("No chats on this phone yet.");
  expect(words({ settling: false })).not.toContain("Loading chats");
});

test("the pills are drawn at once with every pill the phone knows, touchable and spoken, whatever is still being read (C146)", () => {
  for (const kind of ["ios", "android"] as const) {
    const bar = page(kind).tree();
    // No pill waits for another and none is hidden behind a layer that takes the touch.
    expect(
      (kind === "ios" ? pillNames(bar) : chipNames(bar)).length,
    ).toBeGreaterThan(0);
  }
  env.system.os = "ios";
});

test("Chats waits on the connections and a Space's chats, and says so as what to draw placeholders for; the pills wait for nothing (C146)", () => {
  const known = {
    connecting: false,
    membership: { kind: "every" } as const,
  };
  // A cold start: connections opening decides the list.
  expect(waitingOf({ ...known, connecting: true })).toEqual({
    connecting: true,
    settling: true,
  });
  expect(waitingOf(known)).toEqual({ connecting: false, settling: false });
  // A Space whose chats are being checked holds the list.
  expect(waitingOf({ ...known, membership: { kind: "pending" } })).toEqual({
    connecting: false,
    settling: true,
  });
  expect(
    waitingOf({
      ...known,
      membership: { kind: "listed", keys: new Set(), complete: false },
    }),
  ).toMatchObject({ settling: true });
});

test("the list says when it moves and stops, so photo reads wait for it to settle", () => {
  const { tree, log } = page("ios");
  const [list] = nodes(tree(), "FlashList");
  for (const event of [
    "onScrollBeginDrag",
    "onScrollEndDrag",
    "onMomentumScrollBegin",
    "onMomentumScrollEnd",
  ])
    (list?.props[event] as () => void)();
  expect(log).toEqual([
    "scrolling true",
    "scrolling false",
    "scrolling true",
    "scrolling false",
  ]);
});

const NOTICES = {
  draftsFailed: false,
  accountNotices: [],
  status: "",
  failed: [],
  onRetry: noop,
  offerLink: false,
  onLink: noop,
};

test("with nothing to say the notices draw nothing", () => {
  expect(everyNode(draw(ChatsNotices, NOTICES))).toHaveLength(0);
});

test("the notices are callouts: a ban as a loss and a quiet source as a caution, a draft that failed, a network that did not read with Try again, and the status with Link", () => {
  onPlatform("ios");
  const log: string[] = [];
  const tree = draw(ChatsNotices, {
    ...NOTICES,
    accountNotices: [
      { text: "WhatsApp banned this account", tone: "blocked" },
      { text: "Instagram is quiet", tone: "warning" },
    ],
    draftsFailed: true,
    failed: ["whatsapp"],
    onRetry: () => log.push("retry"),
    status: "Opening connections · More accounts in Connections",
    offerLink: true,
    onLink: () => log.push("link"),
  });
  const spoken = everyNode(tree)
    .map(accessibilityLabelOf)
    .filter((label): label is string => label !== undefined);
  expect(spoken).toEqual(
    expect.arrayContaining([
      "WhatsApp banned this account",
      "Instagram is quiet",
      "Drafts could not be saved on this device.",
      "WhatsApp chats could not be read.",
      "Opening connections · More accounts in Connections",
    ]),
  );
  (pressable(tree, "Try again").props.onPress as () => void)();
  (pressable(tree, "Link a chat app").props.onPress as () => void)();
  expect(log).toEqual(["retry", "link"]);
});
