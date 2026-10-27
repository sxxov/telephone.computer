import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  everyNode,
  modifierOf,
  nodes,
  styleOf,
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
  // The observer of the bar's search field and the mark of the page's top.
  expect(firstAt(tree, "SearchBarFillView")).toBeGreaterThan(content);
  expect(firstAt(tree, "ScrollEdgeView")).toBeGreaterThan(content);
});

test("a form draws its bar's views after the form, and a screen header after its pills", () => {
  onPlatform("ios");
  const page = draw(FormScreen, form({ title: "Space", search }));
  expect(firstAt(page, "Form")).toBeGreaterThanOrEqual(0);
  expect(firstAt(page, "SearchBarFillView")).toBeGreaterThan(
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
  expect(firstAt(header, "SearchBarFillView")).toBeGreaterThan(pills);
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
