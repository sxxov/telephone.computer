import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  everyNode,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { warmRoles } from "./ui-glyph.support";
import { kitModule, words } from "./ui-kit.support";

// The screen templates (ui-library.md §7.9): one header stack on both
// platforms (bar, large title, search, pills, then content, with the measured
// header roles), the list, form, sheet and flow templates that own their
// surface context and the action area's inset, and the selection bar. These
// pin the rules, not a look.

const screens = await kitModule("screens/index.ts");
const ScreenHeader = screens.ScreenHeader as Component;
const ListScreen = screens.ListScreen as Component;
const FormScreen = screens.FormScreen as Component;
const SheetScreen = screens.SheetScreen as Component;
const FlowPage = screens.FlowPage as Component;
const SelectionBar = screens.SelectionBar as Component;
const FormSection = (await kitModule("lists/index.ts"))
  .FormSection as Component;
const FormRow = (await kitModule("lists/index.ts")).FormRow as Component;
const screensOverlay = await kitModule("overlays/index.ts");
const primitives = await kitModule("primitives/index.ts");

const noop = () => undefined;

function onPlatform(kind: ThemeKind) {
  useThemeKind(kind);
  env.system.os = kind.startsWith("android") ? "android" : "ios";
}

/** The options the screen gave its route, merged in the order it declared them. */
function barOf(tree: unknown): Record<string, unknown> {
  return Object.assign(
    {},
    ...nodes(tree, "Stack.Screen").map(
      (node: r<Node>) => node.props.options as Record<string, unknown>,
    ),
  ) as Record<string, unknown>;
}

/** The chats header: title, search and the Space pills; what it told the screen is in `heard`. */
function chatsHeader(heard: string[] = []) {
  return {
    title: "Chats",
    search: {
      value: "",
      onChange: noop,
      placeholder: "Search messages and memories",
      onActiveChange: (active: boolean) => heard.push(`active ${active}`),
    },
    filters: {
      items: [
        { key: "all", label: "All" },
        { key: "family", label: "Family", count: 7 },
      ],
      selected: "all",
      onChange: noop,
      add: { label: "New Space", onPress: noop },
      accessibilityLabel: "Spaces",
    },
  };
}

const withText = (tree: unknown, words: string) =>
  nodes(tree, "Text").filter((node: r<Node>) => text(node) === words);

test("iOS: the header is the system bar with its large title, the chevron-only back (R-8) and the stacked search (R-6); only the pills are content", () => {
  onPlatform("ios");
  const tree = draw(ScreenHeader, chatsHeader());
  expect(barOf(tree)).toMatchObject({
    title: "Chats",
    headerTransparent: true,
    headerLargeTitleEnabled: true,
    headerBackButtonDisplayMode: "minimal",
  });
  expect(nodes(tree, "Stack.SearchBar")[0]?.props).toMatchObject({
    placement: "stacked",
    hideWhenScrolling: false,
  });
  // The title is the bar's, never drawn again in content; the pills are content, with the list's gap under them.
  expect(withText(tree, "Chats")).toHaveLength(0);
  // The count follows the name as words of its own, quieter than it (AD0-38).
  expect(words(tree)).toContain("Family7");
  expect(words(tree)).toContain("Family, 7 unread");
  expect(
    nodes(tree, "View").some(
      (node: r<Node>) =>
        styleOf(node).paddingBottom ===
        env.theme.layout.headerToList - env.theme.layout.pillsBarRoom,
    ),
  ).toBe(true);
  // An inline header keeps the system's back and the centred title.
  const inline = barOf(
    draw(ScreenHeader, { title: "Info", display: "inline" }),
  );
  expect(inline).toMatchObject({
    title: "Info",
    headerLargeTitleEnabled: false,
  });
  expect(inline.headerBackButtonDisplayMode).toBeUndefined();
});

test("Android: the large title is drawn in content in screenTitle, then the 48 dp field and the pills, spaced by the header roles; the toolbar has no title and no search icon (R3-17)", () => {
  onPlatform("android");
  const tree = draw(ScreenHeader, chatsHeader());
  expect(barOf(tree)).toMatchObject({ title: "Chats", headerTitle: "" });
  const [title] = withText(tree, "Chats");
  expect(styleOf(title!)).toMatchObject({ fontSize: 28, lineHeight: 36 });
  expect(nodes(tree, "SearchFieldView")).toHaveLength(1);
  expect(nodes(tree, "Stack.SearchBar")).toHaveLength(0);
  expect(nodes(tree, "Stack.Toolbar.Button")).toHaveLength(0);
  const { layout } = env.theme;
  const margins = everyNode(tree).map(
    (node: r<Node>) => styleOf(node).marginTop,
  );
  // The field under the title, then the pills under the field as drawn: the role less the pills' bar's invisible
  // touch room (AD0-16), and 16 dp is what a control is from the next one and from the list.
  expect(margins).toContain(layout.headerTitleToControl);
  expect(margins).toContain(
    layout.headerControlGap - env.theme.layout.pillsBarRoom,
  );
  expect(layout.headerTitleToControl).toBe(8);
  expect(layout.headerControlGap).toBe(16);
  expect(layout.headerToList).toBe(16);
  // Inline: the toolbar's own title, nothing in content.
  const inline = draw(ScreenHeader, { title: "Info", display: "inline" });
  expect(barOf(inline)).toMatchObject({ headerTitle: "Info" });
  expect(withText(inline, "Info")).toHaveLength(0);
});

test("while search is active the title and the pills give way on both platforms, and the screen hears it", () => {
  for (const kind of ["android", "ios"] as const) {
    onPlatform(kind);
    const heard: string[] = [];
    const header = mount(ScreenHeader, chatsHeader(heard));
    header.flush();
    if (kind === "android") {
      const field = nodes(header.tree, "View").find(
        (node: r<Node>) => node.props.onTouchStart !== undefined,
      );
      (field!.props.onTouchStart as () => void)();
    } else {
      const bar = nodes(header.tree, "Stack.SearchBar")[0]!;
      (bar.props.onFocus as () => void)();
    }
    header.flush();
    expect({ kind, heard }).toEqual({ kind, heard: ["active true"] });
    expect(withText(header.tree, "Chats")).toHaveLength(0);
    expect(words(header.tree)).not.toContain("Family 7");
  }
});

/** A list page of three people, grouped on the page tone. */
function people(extra: r<Record<string, unknown>> = {}) {
  return {
    header: { title: "Members" },
    surface: "page",
    items: ["Aisha", "Hafiz", "Priya"],
    keyOf: (name: string) => name,
    renderItem: (name: string) => createElement("Text", { children: name }),
    ...extra,
  };
}

test("Android: a scrolling list's large title moves into the toolbar once it has gone under the bar, and back", () => {
  onPlatform("android");
  const list = mount(ListScreen, people());
  list.flush();
  const titleBox = nodes(list.tree, "View").find(
    (node: r<Node>) => node.props.onLayout !== undefined,
  )!;
  (titleBox.props.onLayout as (event: unknown) => void)({
    nativeEvent: { layout: { y: 8, height: 36 } },
  });
  const scroll = (y: number) => {
    const rows = nodes(list.tree, "FlashList")[0]!;
    (rows.props.onScroll as (event: unknown) => void)({
      nativeEvent: { contentOffset: { y } },
    });
    list.flush();
  };
  expect(barOf(list.tree).headerTitle).toBe("");
  scroll(43);
  expect(barOf(list.tree).headerTitle).toBe("");
  scroll(44);
  expect(barOf(list.tree).headerTitle).toBe("Members");
  scroll(0);
  expect(barOf(list.tree).headerTitle).toBe("");
});

test("the plain list: iOS's plain page edge to edge; Android keeps the header on the page tone over one raised container with large top corners (RFC §11)", () => {
  const chats = {
    header: chatsHeader(),
    items: ["Mum", "Hafiz"],
    keyOf: (name: string) => name,
    renderItem: (name: string) => createElement("Text", { children: name }),
  };
  onPlatform("ios");
  const ios = draw(ListScreen, chats);
  const { surface } = env.theme.color;
  expect(barOf(ios)).toMatchObject({
    contentStyle: { backgroundColor: surface.plain },
  });
  expect(text(nodes(ios, "FlashList")[0])).toContain("Mum");
  onPlatform("android");
  const android = draw(ListScreen, chats);
  const [container] = nodes(android, "View").filter(
    (node: r<Node>) =>
      styleOf(node).borderTopLeftRadius === env.theme.radius.sheet,
  );
  expect(styleOf(container!)).toMatchObject({
    backgroundColor: env.theme.color.surface.screen.raised,
    borderTopRightRadius: env.theme.radius.sheet,
    overflow: "hidden",
  });
  // The rows scroll inside the container; the title stays above it, so it never moves into the toolbar.
  expect(text(nodes(container, "FlashList")[0])).toContain("Mum");
  expect(text(nodes(container, "FlashList")[0])).not.toContain("Chats");
  expect(withText(android, "Chats")).toHaveLength(1);
});

test("a list's empty state, its status at the end, the next page, and the end clearing the action area", () => {
  onPlatform("android");
  const empty = draw(
    ListScreen,
    people({ items: [], empty: { title: "No members yet" } }),
  );
  expect(text(empty)).toContain("No members yet");
  const more = () => "more";
  const props = people({
    status: { state: "loading", label: "Reading members…" },
    onEndReached: more,
    action: { primary: { label: "Invite people", onPress: noop } },
  });
  const reading = mount(ListScreen, props);
  const rows = nodes(reading.tree, "FlashList")[0]!;
  expect(rows.props.onEndReached).toBe(more);
  expect(words(reading.tree)).toContain("Reading members…");
  expect(words(reading.tree)).toContain("Invite people");
  // The area reports its height with its fade (24 above it); the rows' end then leaves that room.
  const area = nodes(reading.tree, "View").find(
    (node: r<Node>) => styleOf(node).position === "absolute",
  )!;
  (area.props.onLayout as (event: unknown) => void)({
    nativeEvent: { layout: { height: 120 } },
  });
  reading.update(props);
  const end = nodes(reading.tree, "View").filter(
    (node: r<Node>) =>
      styleOf(node).paddingBottom === 120 + env.theme.spacing[6],
  );
  expect(end).toHaveLength(1);
});

/** The chats as a plain list with its search results, its callouts and its bar buttons. */
function chatsList(
  heard: wr<string[]>,
  extra: r<Record<string, unknown>> = {},
) {
  return {
    header: {
      ...chatsHeader(heard),
      actions: {
        leading: { label: "Settings", icon: "person", onPress: noop },
        trailing: [{ label: "New chat", icon: "compose", onPress: noop }],
      },
    },
    before: createElement("View", { testID: "callouts" }),
    searchResults: createElement("View", { testID: "results" }),
    items: ["Mum", "Hafiz"],
    keyOf: (name: string) => name,
    renderItem: (name: string) => createElement("Text", { children: name }),
    onScrollingChange: (moving: boolean) => heard.push(`moving ${moving}`),
    ...extra,
  };
}

const testIds = (tree: unknown) =>
  everyNode(tree).map((node: r<Node>) => node.props.testID);

test("a list's callouts sit above its rows, and while search is active its results take the rows' place; Android's toolbar and its buttons give way to the field", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const heard: string[] = [];
    const list = mount(ListScreen, chatsList(heard));
    list.flush();
    const rows = nodes(list.tree, "FlashList")[0]!;
    expect(testIds(rows)).toContain("callouts");
    expect(testIds(list.tree)).not.toContain("results");
    expect(nodes(list.tree, "Stack.Toolbar").length).toBeGreaterThan(0);
    if (kind === "android") {
      const field = nodes(list.tree, "View").find(
        (node: r<Node>) => node.props.onTouchStart !== undefined,
      );
      (field!.props.onTouchStart as () => void)();
    } else {
      (nodes(list.tree, "Stack.SearchBar")[0]!.props.onFocus as () => void)();
    }
    list.flush();
    expect(testIds(list.tree)).toContain("results");
    if (kind === "android") {
      expect(testIds(list.tree)).not.toContain("callouts");
      expect(nodes(list.tree, "FlashList")).toHaveLength(0);
      // The toolbar's buttons would show the bar again, so they go with it; the field sits under the status bar.
      expect(barOf(list.tree).headerShown).toBe(false);
      expect(nodes(list.tree, "Stack.Toolbar")).toHaveLength(0);
      expect(nodes(list.tree, "SearchFieldView")).toHaveLength(1);
    } else {
      // iOS keeps the rows (and the pills above them) mounted under the results, out of reach, never swapped out (W5-home).
      expect(testIds(list.tree)).toContain("callouts");
      expect(nodes(list.tree, "FlashList")).toHaveLength(1);
      expect(barOf(list.tree).headerShown).toBe(true);
      expect(nodes(list.tree, "Stack.Toolbar").length).toBeGreaterThan(0);
    }
  }
  onPlatform("ios");
});

/** The wrapper that keeps iOS's rows out of reach while the results are over them. */
const keptRows = (tree: unknown) =>
  nodes(tree, "View").find(
    (node: r<Node>) => node.props.accessibilityElementsHidden !== undefined,
  )!;

/** The results' layer over the rows: its container, when it is drawn. */
const resultsLayer = (tree: unknown) =>
  nodes(tree, "Animated.View").find((node: r<Node>) =>
    testIds(node).includes("results"),
  );

test("iOS: search opens as one motion: the rows stay mounted and in place, out of touch and VoiceOver's reach, while the results fade in over them on the page's tone; Cancel fades them out and takes the layer away (W5-home: opening search jumped)", () => {
  onPlatform("ios");
  env.native.motion.length = 0;
  const list = mount(ListScreen, chatsList([]));
  list.flush();
  // Not searching: the rows are reachable, and no layer is drawn.
  expect(keptRows(list.tree).props).toMatchObject({
    pointerEvents: "auto",
    accessibilityElementsHidden: false,
  });
  expect(resultsLayer(list.tree)).toBeUndefined();
  const bar = () => nodes(list.tree, "Stack.SearchBar")[0]!;
  (bar().props.onFocus as () => void)();
  list.flush();
  const layer = resultsLayer(list.tree)!;
  expect(layer.props.pointerEvents).toBe("auto");
  // Over the rows, filling the page, in the page's own tone (the rows never show through).
  expect(styleOf(layer).position).toBe("absolute");
  expect(styleOf(layer).backgroundColor).toBeDefined();
  expect(keptRows(list.tree).props).toMatchObject({
    pointerEvents: "none",
    accessibilityElementsHidden: true,
    importantForAccessibility: "no-hide-descendants",
  });
  // The rows are still the one list drawn, with what sits above them, for the fade to cover.
  expect(nodes(list.tree, "FlashList")).toHaveLength(1);
  expect(testIds(list.tree)).toContain("callouts");
  expect(env.native.motion).toContain("timing 1 js");
  // Cancel: the results fade out, then the layer is taken away and the rows are reachable again.
  (bar().props.onCancelButtonPress as () => void)();
  list.flush();
  expect(env.native.motion).toContain("timing 0 js");
  expect(resultsLayer(list.tree)).toBeUndefined();
  expect(keptRows(list.tree).props).toMatchObject({
    pointerEvents: "auto",
    accessibilityElementsHidden: false,
  });
});

test("the list's scroll indicator ends where its end room does, so it keeps clear of the fade a bottom floor or action area draws under the rows (AD5-6)", () => {
  onPlatform("ios");
  // The room is what the floor or the area reports on layout, so a list drawn without either has none to keep clear of.
  const rows = nodes(draw(ListScreen, people()), "FlashList")[0]!;
  expect(rows.props.scrollIndicatorInsets).toEqual({ bottom: 0 });
});

test("an empty list's state takes the room under the header and centres in it; the rows say when they start and stop moving", () => {
  onPlatform("android");
  const heard: string[] = [];
  const empty = draw(
    ListScreen,
    chatsList(heard, { items: [], empty: { title: "No chats yet" } }),
  );
  const [rows] = nodes(empty, "FlashList");
  expect(rows?.props.contentContainerStyle).toEqual({ flexGrow: 1 });
  const state = nodes(rows, "View").find(
    (node: r<Node>) => styleOf(node).justifyContent === "center",
  );
  expect(styleOf(state!)).toMatchObject({ flexGrow: 1 });
  expect(text(state)).toContain("No chats yet");
  const full = nodes(draw(ListScreen, chatsList(heard)), "FlashList")[0]!;
  expect(full.props.contentContainerStyle).toBeUndefined();
  for (const event of [
    "onScrollBeginDrag",
    "onScrollEndDrag",
    "onMomentumScrollBegin",
    "onMomentumScrollEnd",
  ])
    (full.props[event] as () => void)();
  expect(heard).toEqual([
    "moving true",
    "moving false",
    "moving true",
    "moving false",
  ]);
  onPlatform("ios");
});

test("a form inside a sheet takes the modal pairs by itself (SurfaceContext); the sheet's title shows on both platforms (R3-34)", () => {
  const form = () =>
    createElement(FormScreen, {
      children: createElement(FormSection, {
        title: "Messages",
        children: createElement(FormRow, { title: "Mum" }),
      }),
    });
  onPlatform("ios");
  const ios = draw(SheetScreen, { title: "Sources", children: form() });
  const { modal } = env.theme.color.surface;
  expect(barOf(ios)).toMatchObject({ title: "Sources" });
  expect(modifierOf(nodes(ios, "Form")[0]!, "background")).toMatchObject({
    style: modal.base,
  });
  expect(
    modifierOf(nodes(ios, "Section")[0]!, "listRowBackground"),
  ).toMatchObject({ color: modal.raised });
  onPlatform("android-dark");
  const android = draw(SheetScreen, { title: "Sources", children: form() });
  expect(barOf(android)).toMatchObject({ headerShown: false });
  const sheet = env.theme.color.surface.modal;
  // The handle, then the title right under it in the heading style.
  const [title] = withText(android, "Sources");
  expect(styleOf(title!)).toMatchObject({ fontSize: 22 });
  expect(
    nodes(android, "View").some(
      (node: r<Node>) => styleOf(node).backgroundColor === sheet.base,
    ),
  ).toBe(true);
  // Dark: the sheet lifts a step from the screen's black page (§0 R-1).
  expect(sheet.base).not.toBe(env.theme.color.surface.screen.base);
});

test("a form page: the header in the bar on iOS, the large title as the form's first block on Android, and its bottom action", () => {
  const page = {
    header: { title: "Settings" },
    action: { primary: { label: "Save", onPress: noop } },
    children: createElement(FormSection, {
      children: createElement(FormRow, { title: "Name" }),
    }),
  };
  onPlatform("ios");
  const ios = draw(FormScreen, page);
  expect(barOf(ios)).toMatchObject({ headerLargeTitleEnabled: true });
  expect(withText(ios, "Settings")).toHaveLength(0);
  expect(words(ios)).toContain("Save");
  onPlatform("android");
  const android = draw(FormScreen, page);
  expect(barOf(android)).toMatchObject({ headerTitle: "" });
  const [title] = withText(android, "Settings");
  expect(styleOf(title!)).toMatchObject({ fontSize: 28 });
});

test("a form with a profile: the photo and words hosted first, the actions as the form's own native row under them on both platforms (R-13)", () => {
  const pressed: string[] = [];
  const page = {
    profile: {
      name: "Tan family",
      subtitle: "6 members",
      badge: "whatsapp",
      actions: [
        {
          key: "search",
          label: "Search",
          icon: "search",
          onPress: () => pressed.push("search"),
        },
        {
          key: "open",
          label: "Open in app",
          icon: "openInApp",
          accessibilityLabel: "Open WhatsApp",
          onPress: () => pressed.push("open"),
        },
      ],
    },
    children: createElement(FormSection, {
      title: "Memories",
      children: createElement(FormRow, { title: "View memories" }),
    }),
  };
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const tree = draw(FormScreen, page);
    const said = words(tree);
    for (const word of ["Tan family", "6 members", "Search", "Open in app"])
      expect(said).toContain(word);
    expect(said.indexOf("6 members")).toBeLessThan(said.indexOf("Search"));
    expect(said.indexOf("Open in app")).toBeLessThan(said.indexOf("Memories"));
    // The name is hosted React Native; the tiles are native, and no host sits inside the hosted view.
    const hosted = nodes(
      tree,
      kind === "ios" ? "SwiftRNHostView" : "ComposeRNHostView",
    );
    expect(text(hosted[0])).toContain("Tan family");
    for (const view of hosted) expect(text(view)).not.toContain("Search");
    const tiles = nodes(
      tree,
      kind === "ios" ? "SwiftButton" : "FilledTonalButton",
    );
    expect(tiles).toHaveLength(2);
    for (const tile of tiles)
      (tile.props[kind === "ios" ? "onPress" : "onClick"] as () => void)();
  }
  expect(pressed).toEqual(["search", "open", "search", "open"]);
  onPlatform("ios");
});

const step = {
  title: "Name Your Space",
  subtitle: "A Space shares memories.",
  step: { step: 2, count: 4 },
  children: createElement("Text", { children: "The step's content" }),
  action: {
    primary: { label: "Continue", onPress: noop },
    secondary: { label: "Not now", emphasis: "tertiary", onPress: noop },
  },
};

test("a flow step: the large title on both platforms, the blocks a section apart, the step progress 24 from the words above and the first block below (R3-45, AD2-13), and one prominent primary", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    const tree = draw(FlowPage, step);
    const bar = barOf(tree);
    const titles = withText(tree, "Name Your Space");
    if (kind === "ios") {
      expect(bar).toMatchObject({
        headerLargeTitleEnabled: true,
        headerBackButtonDisplayMode: "minimal",
      });
      expect(titles).toHaveLength(0);
    } else {
      expect(bar.headerTitle).toBe("");
      expect(styleOf(titles[0]!)).toMatchObject({ fontSize: 28 });
    }
    // The step progress keeps one gap, 24, from the words above it and from the first block under it (AD2-13).
    const nearStep = nodes(tree, "View").filter(
      (node: r<Node>) => styleOf(node).paddingTop === env.theme.spacing[6],
    );
    expect(nearStep.map((node: r<Node>) => text(node))).toEqual([
      "Step 2 of 4",
      "The step's content",
    ]);
    expect(text(tree)).toContain("A Space shares memories.");
    expect(words(tree)).toContain("Continue");
    expect(words(tree)).toContain("Not now");
  }
});

test("a flow step with stages of its own: its back replaces the stack's back and swipe", async () => {
  onPlatform("android");
  await warmRoles(["back"], env.theme.color.text.primary);
  const back = () => "back";
  const tree = draw(FlowPage, { ...step, onBack: back });
  expect(barOf(tree)).toMatchObject({
    headerBackVisible: false,
    gestureEnabled: false,
  });
  // Android draws the page's own back where the system back sits (useBarActions), named and pressed as Back.
  const button = leadingGlyph(tree, "Back");
  expect(modifierOf(button!, "clickable").eventListener).toBe(back);
});

/** The glyph Android's bar draws on its leading side, where the system back sits, by what it is named. */
function leadingGlyph(tree: unknown, label: string): Node | undefined {
  return nodes(tree, "Box").find((node: r<Node>) =>
    modifiersOf(node).some(
      (modifier) =>
        modifier.$type === "semantics" && modifier.contentDescription === label,
    ),
  );
}

const selection = {
  title: "2 selected",
  actions: [
    { key: "forward", label: "Forward", icon: "forwardMessage", onPress: noop },
    { key: "copy", label: "Copy", icon: "copy", onPress: noop },
    {
      key: "delete",
      label: "Delete",
      icon: "trash",
      tone: "destructive",
      onPress: noop,
    },
  ],
  onClose: noop,
};

test("selection mode: Android's contextual bar holds the close and the actions; iOS's toolbar holds the actions at the bottom", async () => {
  onPlatform("android");
  await warmRoles(
    ["close", "forwardMessage", "copy", "trash"],
    env.theme.color.text.primary,
  );
  const android = draw(SelectionBar, selection);
  expect(barOf(android)).toMatchObject({
    headerTitle: "2 selected",
    headerBackVisible: false,
  });
  const labels = (tree: unknown) =>
    nodes(tree, "Stack.Toolbar.Button").map(
      (node: r<Node>) => node.props.accessibilityLabel,
    );
  expect(leadingGlyph(android, "Close")).toBeDefined();
  expect(labels(android)).toEqual(["Forward", "Copy", "Delete"]);
  onPlatform("ios");
  const ios = draw(SelectionBar, selection);
  const bottom = nodes(ios, "Stack.Toolbar").find(
    (node: r<Node>) => node.props.placement === "bottom",
  )!;
  expect(labels(bottom)).toEqual(["Forward", "Copy", "Delete"]);
  // One flexible space on each side and none between the actions, so they are one capsule (AD0-65).
  const parts = everyNode(bottom)
    .map((node: r<Node>) => String(node.type))
    .filter((type: string) => type.startsWith("Stack.Toolbar."))
    .filter((type: string) => type !== "Stack.Toolbar");
  expect(parts).toEqual([
    "Stack.Toolbar.Spacer",
    "Stack.Toolbar.Button",
    "Stack.Toolbar.Button",
    "Stack.Toolbar.Button",
    "Stack.Toolbar.Spacer",
  ]);
  const remove = nodes(bottom, "Stack.Toolbar.Button")[2]!;
  expect(remove.props.tintColor).toBe(env.theme.color.status.destructive);
  expect(labels(ios)).toContain("Close");
});

test("a sheet over the screen draws its content on the modal surface: a raised group inside is the modal raised tone (§0 R-1)", () => {
  const Sheet = screensOverlay.Sheet as Component;
  const Surface = primitives.Surface as Component;
  for (const kind of ["ios-dark", "android-dark"] as const) {
    onPlatform(kind);
    const tree = draw(Sheet, {
      open: true,
      onDismiss: noop,
      title: "Reply",
      children: createElement(Surface, { level: "raised", children: "Group" }),
    });
    const { modal } = env.theme.color.surface;
    const fills = nodes(tree, "View").map(
      (node: r<Node>) => styleOf(node).backgroundColor,
    );
    expect({ kind, base: fills.includes(modal.base) }).toEqual({
      kind,
      base: true,
    });
    expect({ kind, raised: fills.includes(modal.raised) }).toEqual({
      kind,
      raised: true,
    });
  }
});

test("Android: the bottom action stands on the page around it, a sheet's own base in a sheet (§0 R-1)", () => {
  onPlatform("android-dark");
  const action = { primary: { label: "Done", onPress: noop } };
  const band = (tree: unknown) =>
    styleOf(
      nodes(tree, "View").find(
        (node: r<Node>) => styleOf(node).position === "absolute",
      )!,
    ).backgroundColor;
  const { surface } = env.theme.color;
  expect(
    band(draw(SheetScreen, { title: "Sources", children: "Rows", action })),
  ).toBe(surface.modal.base);
  expect(band(draw(FlowPage, { ...step, action }))).toBe(surface.screen.base);
});
