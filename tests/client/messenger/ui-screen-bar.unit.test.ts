import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  everyNode,
  mount,
  modifierOf,
  modifiersOf,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { scrollEdge } from "./ui-native.support";
import { kitModule } from "./ui-kit.support";

// How the screen templates draw the bar's native companions on iOS (UL-55, AD4-1, AD4-3, AD4-6): the search observer and
// the top mark are views, and a view in front of the page's content ends the system's search for the page's scroll view
// (it follows the screen's first child down), so the large title stopped collapsing, no edge effect was drawn under the
// bar and the form's top inset was wrong. These pin the order and what the bar and the form ask of the system.

const screens = await kitModule("screens/index.ts");
const ScreenHeader = screens.ScreenHeader as Component;
const ListScreen = screens.ListScreen as Component;
const FormScreen = screens.FormScreen as Component;
const FlowPage = screens.FlowPage as Component;
const FormSection = (await kitModule("lists/index.ts"))
  .FormSection as Component;
const FormRow = (await kitModule("lists/index.ts")).FormRow as Component;

const noop = () => undefined;

function onPlatform(kind: ThemeKind) {
  useThemeKind(kind);
  env.system.os = kind.startsWith("android") ? "android" : "ios";
}

const search = { value: "", onChange: noop, placeholder: "Search chats" };

const FILTERS = {
  items: [{ key: "all", label: "All" }],
  selected: "all",
  onChange: noop,
  accessibilityLabel: "Spaces",
};

/** The route options the screen gave, merged in the order it declared them. */
function barOf(tree: unknown): Record<string, unknown> {
  return Object.assign(
    {},
    ...nodes(tree, "Stack.Screen").map(
      (node: r<Node>) => node.props.options as Record<string, unknown>,
    ),
  ) as Record<string, unknown>;
}

/** Where a host element first appears in the tree, in document order, or -1. */
function firstAt(tree: unknown, type: string): number {
  return everyNode(tree).findIndex((node: r<Node>) => node.type === type);
}

const rows = {
  items: ["Mum"],
  keyOf: (name: string) => name,
  renderItem: (name: string) => createElement("Text", { children: name }),
};

const form = (header: r<Record<string, unknown>>) => ({
  header,
  children: createElement(FormSection, {
    children: createElement(FormRow, { title: "Name" }),
  }),
});

test("a list draws its bar's views after its rows, never before them", () => {
  onPlatform("ios");
  const tree = draw(ListScreen, {
    ...rows,
    header: { title: "Chats", search },
  });
  const content = firstAt(tree, "FlashList");
  expect(content).toBeGreaterThanOrEqual(0);
  // The bar's search field and the mark of the page's top.
  expect(firstAt(tree, "Stack.SearchBar")).toBeGreaterThan(content);
  expect(firstAt(tree, "ScrollEdgeView")).toBeGreaterThan(content);
});

test("a form draws its bar's views after the form, and a screen header after its pills", () => {
  onPlatform("ios");
  const page = draw(FormScreen, form({ title: "Space", search }));
  expect(firstAt(page, "Form")).toBeGreaterThanOrEqual(0);
  expect(firstAt(page, "Stack.SearchBar")).toBeGreaterThan(
    firstAt(page, "Form"),
  );
  expect(firstAt(page, "ScrollEdgeView")).toBeGreaterThan(
    firstAt(page, "Form"),
  );
  const header = draw(ScreenHeader, {
    title: "Chats",
    search,
    filters: FILTERS,
  });
  const pills = firstAt(header, "SwiftHost");
  expect(pills).toBeGreaterThanOrEqual(0);
  expect(firstAt(header, "Stack.SearchBar")).toBeGreaterThan(pills);
});

test("a flow page draws its bar's top mark after its body and its action area", () => {
  onPlatform("ios");
  const tree = draw(FlowPage, {
    title: "Create a Space",
    children: createElement("View", { testID: "body" }),
    action: { primary: { label: "Continue", onPress: noop } },
  });
  const all = everyNode(tree);
  const top = all.findIndex(
    (node: r<Node>) =>
      node.type === "ScrollEdgeView" && node.props.edge === "top",
  );
  expect(top).toBeGreaterThan(
    all.findIndex((node: r<Node>) => node.props.testID === "body"),
  );
  // The action area's own container (the bottom edge) comes before it.
  expect(top).toBeGreaterThan(
    all.findIndex(
      (node: r<Node>) =>
        node.type === "ScrollEdgeView" && node.props.edge === undefined,
    ),
  );
});

test("a large-title page marks its top for the scroll edge module; an inline, an opaque, an Android page and a build without the module do not", () => {
  onPlatform("ios");
  const mark = nodes(
    draw(FormScreen, form({ title: "Settings" })),
    "ScrollEdgeView",
  );
  expect(mark).toHaveLength(1);
  expect(mark[0]!.props).toMatchObject({
    edge: "top",
    pointerEvents: "none",
  });
  // A hairline at the page's top that takes no room.
  expect(styleOf(mark[0]!)).toMatchObject({ position: "absolute", top: 0 });
  const marks = (header: r<Record<string, unknown>>) =>
    nodes(draw(FormScreen, form(header)), "ScrollEdgeView").length;
  expect(marks({ title: "Info", display: "inline" })).toBe(0);
  expect(marks({ title: "Pick", opaque: true })).toBe(0);
  scrollEdge.available = false;
  expect(marks({ title: "Settings" })).toBe(0);
  scrollEdge.available = true;
  onPlatform("android");
  expect(marks({ title: "Settings" })).toBe(0);
  onPlatform("ios");
});

test("an iOS form's keyboard goes with a drag of the form, as the system's own forms do: a number pad has no return key (v0.1 first-run keyboard)", () => {
  onPlatform("ios");
  const page = draw(FormScreen, form({ title: "Settings" }));
  expect(
    modifierOf(nodes(page, "Form")[0]!, "scrollDismissesKeyboard"),
  ).toMatchObject({ mode: "interactively" });
});

test("every large-title page asks for the soft scroll edge under its bar: the route's option and the form's own SwiftUI style (AD4-3)", () => {
  onPlatform("ios");
  const page = draw(FormScreen, form({ title: "Settings" }));
  expect(barOf(page)).toMatchObject({ scrollEdgeEffects: { top: "soft" } });
  expect(
    modifierOf(nodes(page, "Form")[0]!, "scrollEdgeEffectStyle"),
  ).toMatchObject({ style: "soft", extra: "top" });
  const list = draw(ListScreen, { ...rows, header: { title: "Chats" } });
  expect(barOf(list)).toMatchObject({ scrollEdgeEffects: { top: "soft" } });
  // An opaque bar has nothing scrolling under it.
  const pinned = draw(FormScreen, form({ title: "Pick", opaque: true }));
  expect(barOf(pinned).scrollEdgeEffects).toBeUndefined();
});

/** The native list's lead block of an Android form: the column that tells the header where it sits (AD5-4). */
function leadOf(tree: unknown): r<Node> {
  const column = nodes(tree, "Column").find((node: r<Node>) =>
    modifiersOf(node).some(
      (one: r<{ $type: string }>) => one.$type === "onGloballyPositioned",
    ),
  );
  if (column === undefined) throw new Error("No lead block tracks the list");
  return column;
}

/** The large title laid out in the list's first block: the bar learns where it ends. */
function titleLaidOut(tree: unknown, title: string): void {
  const view = everyNode(tree).find(
    (node: r<Node>) =>
      typeof node.props.onLayout === "function" && text(node) === title,
  );
  if (view === undefined) throw new Error(`No ${title} title in content`);
  (view.props.onLayout as (event: unknown) => void)({
    nativeEvent: { layout: { y: 16, height: 36 } },
  });
}

/** Plays the list's events for the lead block: where it is placed, or that it is gone. */
function listMoves(tree: unknown) {
  const events = (type: string) =>
    modifierOf(leadOf(tree), type).eventListener as (value: unknown) => void;
  return {
    placed: (y: number) => events("onGloballyPositioned")({ y }),
    visible: (visible: boolean) => events("onVisibilityChanged")(visible),
  };
}

test("Android: the native list tells the bar how far it scrolled through its first block, and the large title moves into the bar and the bar steps up one container as content passes under it (AD5-4)", () => {
  onPlatform("android");
  const page = mount(FormScreen, form({ title: "Settings" }));
  const bar = () => barOf(page.tree);
  // At rest: no title in the bar, the page's own tone.
  expect(bar()).toMatchObject({ headerTitle: "" });
  const rest = (bar().headerStyle as { backgroundColor: unknown })
    .backgroundColor;
  titleLaidOut(page.tree, "Settings");
  const moves = listMoves(page.tree);
  moves.placed(80);
  page.flush();
  expect(bar()).toMatchObject({ headerTitle: "" });
  // A few dp of scroll: content is under the bar, and the large title still shows in the page.
  moves.placed(70);
  page.flush();
  const lifted = (bar().headerStyle as { backgroundColor: unknown })
    .backgroundColor;
  expect(bar().headerTitle).toBe("");
  expect(lifted).not.toEqual(rest);
  // The title has gone under the bar: the bar has it.
  listMoves(page.tree).placed(-200);
  page.flush();
  expect(bar()).toMatchObject({ headerTitle: "Settings" });
  expect(
    (bar().headerStyle as { backgroundColor: unknown }).backgroundColor,
  ).toEqual(lifted);
  // Back at the top, the bar is the page's again.
  listMoves(page.tree).placed(80);
  page.flush();
  expect(bar()).toMatchObject({ headerTitle: "" });
  expect(
    (bar().headerStyle as { backgroundColor: unknown }).backgroundColor,
  ).toEqual(rest);
});

test("Android: a list scrolled so fast that its first block left the screen before it passed the bar counts as scrolled; a block that never rested does not (AD5-4)", () => {
  onPlatform("android");
  const page = mount(FormScreen, form({ title: "Settings" }));
  // Not placed yet: leaving is not scrolling.
  listMoves(page.tree).visible(false);
  page.flush();
  expect(barOf(page.tree)).toMatchObject({ headerTitle: "" });
  titleLaidOut(page.tree, "Settings");
  listMoves(page.tree).placed(80);
  listMoves(page.tree).placed(10);
  listMoves(page.tree).visible(false);
  page.flush();
  expect(barOf(page.tree)).toMatchObject({ headerTitle: "Settings" });
});

test("iOS pages do not track a list's first block, and Android's contained list never moves its bar (AD5-4)", () => {
  onPlatform("ios");
  expect(() => leadOf(draw(FormScreen, form({ title: "Settings" })))).toThrow();
  onPlatform("android");
  // The chats' rows scroll inside their container under the page's own header, never under the bar.
  const list = mount(ListScreen, { ...rows, header: { title: "Chats" } });
  const scroll = nodes(list.tree, "FlashList")[0]!.props.onScroll as (
    event: unknown,
  ) => void;
  scroll({ nativeEvent: { contentOffset: { y: 4000 } } });
  list.flush();
  expect(barOf(list.tree)).toMatchObject({ headerTitle: "" });
});

test("a list's selection mode is its bar with the capsule's floor, measured for the list's scope (AD5-6)", () => {
  onPlatform("ios");
  const selection = {
    title: "2 selected",
    actions: [],
    onClose: noop,
  };
  const page = mount(ListScreen, {
    ...rows,
    header: { title: "Chats", display: "inline" },
    selection,
  });
  expect(barOf(page.tree)).toMatchObject({ headerTitle: "2 selected" });
  // The floor's own height is what it tells the list: its room and the 24 pt fade over it.
  const floor = nodes(page.tree, "View").find(
    (node: r<Node>) =>
      styleOf(node).position === "absolute" &&
      styleOf(node).bottom === 0 &&
      typeof node.props.onLayout === "function",
  );
  expect(floor).toBeDefined();
  // The floor reports its measured height (and the fade over it) to the list's scope, as the bottom action does.
  expect(() =>
    (floor!.props.onLayout as (event: unknown) => void)({
      nativeEvent: { layout: { height: 90 } },
    }),
  ).not.toThrow();
  // Without a selection the list has no floor.
  expect(
    nodes(
      draw(ListScreen, { ...rows, header: { title: "Chats" } }),
      "ScrollEdgeView",
    ).filter((node: r<Node>) => node.props.edge === undefined),
  ).toHaveLength(0);
});
