import { expect, test } from "bun:test";
import {
  createElement,
  decorations,
  draw,
  env,
  load,
  nodes,
  pressable,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
  type Node,
} from "./ui.support";

const SearchField = await load("components/SearchField.tsx", "SearchField");
const TabRow = await load("components/TabRow.tsx", "TabRow");
const Menu = await load("components/Menu.tsx", "Menu");
const Chip = await load("components/Chip.tsx", "Chip");
const CardRow = await load("components/CardRow.tsx", "CardRow");
const BottomSheet = await load("components/BottomSheet.tsx", "BottomSheet");
const SectionHeader = await load(
  "components/SectionHeader.tsx",
  "SectionHeader",
);
const ListRow = await load("components/ListRow.tsx", "ListRow");
const Icon = await load("components/Icon.tsx", "Icon");

const noop = () => undefined;

/** The View that directly holds the View with this test id. */
function holderOf(tree: unknown, testID: string): Node {
  const found = nodes(tree, "View").find((node) =>
    [node.props.children]
      .flat()
      .some((child) => (child as Node | null)?.props?.testID === testID),
  );
  if (found === undefined) throw new Error(`Nothing holds ${testID}`);
  return found;
}

function field(overrides: r<Record<string, unknown>> = {}) {
  const calls = {
    typed: [] as string[],
    submitted: [] as string[],
    cleared: 0,
  };
  const props = {
    label: "Search messages and memories",
    placeholder: "Search messages and memories",
    value: "",
    maxLength: 256,
    onChange: (value: string) => calls.typed.push(value),
    onSubmit: (value: string) => calls.submitted.push(value),
    onClear: () => {
      calls.cleared += 1;
    },
    ...overrides,
  };
  return { tree: draw(SearchField, props), calls };
}

test("the search field is a fill capsule that searches when submitted, with the field's own text", () => {
  useThemeKind("ios-glass");
  const { tree, calls } = field();
  const [input] = nodes(tree, "TextInput");
  expect(input?.props).toMatchObject({
    accessibilityLabel: "Search messages and memories",
    placeholder: "Search messages and memories",
    returnKeyType: "search",
    maxLength: 256,
    value: "",
  });
  expect(styleOf(nodes(tree, "View")[0]!)).toMatchObject({
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: env.theme.colors.fill,
  });
  expect(nodes(tree, "Lucide:Search")).toHaveLength(1);
  (input?.props.onChangeText as (value: string) => void)("cli");
  expect(calls.typed).toEqual(["cli"]);
  expect(calls.submitted).toEqual([]);
  // On a busy phone Enter can arrive before the screen drew the last keystrokes.
  (input?.props.onSubmitEditing as (event: unknown) => void)({
    nativeEvent: { text: "  clinic " },
  });
  expect(calls.submitted).toEqual(["clinic"]);
  expect(decorations(tree)).toEqual([]);
});

test("the clear button shows only while the field has text, and is a 44 pt target", () => {
  useThemeKind("ios-glass");
  expect(nodes(field().tree, "Pressable")).toHaveLength(0);
  const { tree, calls } = field({ value: "clinic" });
  const clear = pressable(tree, "Clear search");
  expect(nodes(tree, "Lucide:CircleX")).toHaveLength(1);
  expect(touchHeight(clear)).toBeGreaterThanOrEqual(44);
  (clear.props.onPress as () => void)();
  expect(calls.cleared).toBe(1);
});

test("a scope token names the chat in the field and cannot be removed", () => {
  useThemeKind("ios-glass");
  const { tree } = field({
    token: "Tan family",
    value: "clinic",
    label: "Search Tan family",
  });
  const token = nodes(tree, "View").find(
    (node) => node.props.accessibilityLabel === "Searching in Tan family",
  );
  expect(token?.props.accessibilityRole).toBe("text");
  expect(text(token)).toBe("Tan family");
  expect(styleOf(token!)).toMatchObject({ height: 28, borderRadius: 14 });
  // The only control besides the input is Clear, which empties the text, not the token.
  expect(
    nodes(tree, "Pressable").map((node) => node.props.accessibilityLabel),
  ).toEqual(["Clear search"]);
});

test("on Android the search field is Material's 56 pt fully rounded bar", () => {
  useThemeKind("android");
  const { tree } = field({ token: "Tan family" });
  expect(styleOf(nodes(tree, "View")[0]!)).toMatchObject({
    minHeight: 56,
    borderRadius: 28,
    backgroundColor: "#E3E9EA",
  });
  const token = nodes(tree, "View").find(
    (node) => node.props.accessibilityLabel === "Searching in Tan family",
  );
  expect(styleOf(token!).backgroundColor).toBe("#9EF0F8");
});

const TABS = [
  { key: "all", label: "All" },
  { key: "messages", label: "Messages" },
  { key: "memories", label: "Memories" },
];

function tabs(selected: string) {
  const chosen: string[] = [];
  const tree = draw(TabRow, {
    label: "Search scope",
    tabs: TABS,
    selected,
    onSelect: (key: string) => chosen.push(key),
  });
  return { tree, chosen };
}

test("scope tabs are plain text: the selected one is tint and semibold with a 3 pt bar, the rest secondary", () => {
  useThemeKind("ios-glass");
  const { tree, chosen } = tabs("messages");
  expect(nodes(tree, "View")[0]?.props).toMatchObject({
    accessibilityRole: "tablist",
    accessibilityLabel: "Search scope",
  });
  const buttons = nodes(tree, "Pressable");
  expect(
    buttons.map((node) => [
      node.props.accessibilityLabel,
      (node.props.accessibilityState as { selected: boolean }).selected,
      node.props.accessibilityRole,
    ]),
  ).toEqual([
    ["All", false, "tab"],
    ["Messages", true, "tab"],
    ["Memories", false, "tab"],
  ]);
  const labels = nodes(tree, "Text");
  expect(labels.map((node) => styleOf(node).color)).toEqual([
    env.theme.colors.labelSecondary,
    env.theme.colors.tint,
    env.theme.colors.labelSecondary,
  ]);
  expect(styleOf(labels[1]!)).toMatchObject({
    fontSize: 17,
    fontWeight: "600",
  });
  expect(styleOf(labels[0]!).fontWeight).toBe("400");
  const bars = nodes(tree, "View").filter((node) => styleOf(node).height === 3);
  expect(bars).toHaveLength(1);
  expect(styleOf(bars[0]!)).toMatchObject({
    backgroundColor: env.theme.colors.tint,
    borderRadius: 2,
  });
  for (const button of buttons)
    expect(touchHeight(button)).toBeGreaterThanOrEqual(44);
  (buttons[2]?.props.onPress as () => void)();
  expect(chosen).toEqual(["memories"]);
  expect(decorations(tree)).toEqual([]);
});

test("on Android the tabs are Material text tabs with the same 3 pt indicator", () => {
  useThemeKind("android");
  const { tree } = tabs("all");
  const labels = nodes(tree, "Text");
  expect(styleOf(labels[0]!)).toMatchObject({
    fontSize: 16,
    fontWeight: "500",
    color: "#006971",
  });
  expect(
    nodes(tree, "View").filter((node) => styleOf(node).height === 3),
  ).toHaveLength(1);
});

const SORTS = [
  { key: "relevance", label: "Relevance" },
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
];

function menu(visible = true) {
  const calls = { chosen: [] as string[], closed: 0 };
  const tree = draw(Menu, {
    visible,
    label: "Sort by",
    items: SORTS,
    selected: "newest",
    onSelect: (key: string) => calls.chosen.push(key),
    onClose: () => {
      calls.closed += 1;
    },
    anchor: { top: 92, right: 16 },
  });
  return { tree, calls };
}

test("a hidden menu draws nothing", () => {
  useThemeKind("ios-glass");
  expect(menu(false).tree).toBeNull();
});

test("a pull-down menu marks the chosen item with a check, and choosing reports it", () => {
  useThemeKind("ios-glass");
  const { tree, calls } = menu();
  const list = nodes(tree, "View").find(
    (node) => node.props.accessibilityRole === "menu",
  );
  expect(list?.props.accessibilityLabel).toBe("Sort by");
  const items = nodes(tree, "Pressable").filter(
    (node) => node.props.accessibilityRole === "radio",
  );
  expect(
    items.map((node) => [
      node.props.accessibilityLabel,
      (node.props.accessibilityState as { checked: boolean }).checked,
    ]),
  ).toEqual([
    ["Relevance", false],
    ["Newest first", true],
    ["Oldest first", false],
  ]);
  expect(nodes(tree, "Lucide:Check")).toHaveLength(1);
  for (const item of items)
    expect(touchHeight(item)).toBeGreaterThanOrEqual(44);
  (items[2]?.props.onPress as () => void)();
  expect(calls.chosen).toEqual(["oldest"]);
  const glass = nodes(tree, "View").find((node) => styleOf(node).width === 224);
  expect(styleOf(glass!)).toMatchObject({
    position: "absolute",
    top: 92,
    right: 16,
  });
  expect(nodes(tree, "GlassView")).toHaveLength(1);
  expect(decorations(tree)).toEqual([]);
});

test("a menu closes without a choice: touching outside it, or VoiceOver's escape", () => {
  useThemeKind("ios-glass");
  const { tree, calls } = menu();
  (pressable(tree, "Close Sort by menu").props.onPress as () => void)();
  (nodes(tree, "View")[0]?.props.onAccessibilityEscape as () => void)();
  expect(calls.closed).toBe(2);
  expect(calls.chosen).toEqual([]);
});

test("a chip is a 24 pt capsule: tint for the person's own, a quiet fill otherwise, with an optional mark first", () => {
  useThemeKind("ios-glass");
  const own = draw(Chip, { label: "Yours", tone: "tint", strong: true });
  const [chip] = nodes(own, "View");
  expect(styleOf(chip!)).toMatchObject({
    minHeight: 24,
    borderRadius: 12,
    backgroundColor: env.theme.colors.tintContainer,
  });
  expect(chip?.props.accessibilityLabel).toBe("Yours");
  const [label] = nodes(own, "Text");
  expect(styleOf(label!)).toMatchObject({
    color: env.theme.colors.tint,
    fontSize: 13,
    fontWeight: "600",
  });
  const source = draw(Chip, {
    label: "Tan family · 12 Oct",
    leading: createElement("View", { testID: "badge" }),
  });
  expect(styleOf(nodes(source, "View")[0]!).backgroundColor).toBe(
    env.theme.colors.fill,
  );
  expect(styleOf(nodes(source, "Text")[0]!).color).toBe(env.theme.colors.label);
  expect(
    nodes(source, "View").some((node) => node.props.testID === "badge"),
  ).toBe(true);
  useThemeKind("android");
  const android = draw(Chip, { label: "Yours", tone: "tint" });
  expect(styleOf(nodes(android, "View")[0]!).backgroundColor).toBe("#9EF0F8");
  expect(styleOf(nodes(android, "Text")[0]!).color).toBe("#002023");
});

function card(position: string) {
  return draw(CardRow, {
    position,
    children: createElement("View", { testID: "row" }),
  });
}

test("card rows stack into one rounded grouped card with hairlines between them on iOS", () => {
  useThemeKind("ios-glass");
  const outer = (position: string) =>
    styleOf(nodes(card(position), "View")[0]!);
  expect(outer("first")).toMatchObject({
    borderTopLeftRadius: 18,
    borderBottomLeftRadius: 0,
    backgroundColor: env.theme.colors.surface,
  });
  expect(outer("middle")).toMatchObject({
    borderTopLeftRadius: 0,
    borderBottomRightRadius: 0,
  });
  expect(outer("last")).toMatchObject({
    borderTopLeftRadius: 0,
    borderBottomRightRadius: 18,
  });
  expect(outer("only")).toMatchObject({
    borderTopLeftRadius: 18,
    borderBottomRightRadius: 18,
  });
  const hairlines = (position: string) =>
    nodes(card(position), "View").filter((node) => styleOf(node).height === 1);
  expect(hairlines("first")).toHaveLength(0);
  expect(hairlines("only")).toHaveLength(0);
  expect(hairlines("middle")).toHaveLength(1);
  expect(styleOf(hairlines("last")[0]!)).toMatchObject({
    left: 16,
    backgroundColor: env.theme.colors.separator,
  });
  expect(decorations(card("middle"))).toEqual([]);
});

test("on Android card rows are separate tonal segments with a small gap and no dividers", () => {
  useThemeKind("android");
  const first = styleOf(nodes(card("first"), "View")[0]!);
  const middle = styleOf(nodes(card("middle"), "View")[0]!);
  expect(first).toMatchObject({
    borderTopLeftRadius: 16,
    borderBottomLeftRadius: 4,
  });
  expect(middle).toMatchObject({ borderTopLeftRadius: 4, marginTop: 2 });
  expect(
    nodes(card("middle"), "View").filter((node) => styleOf(node).height === 1),
  ).toHaveLength(0);
});

function sheet(extra: r<Record<string, unknown>>) {
  return draw(BottomSheet, {
    visible: true,
    onClose: noop,
    label: "Search",
    children: createElement("View", { testID: "content" }),
    ...extra,
  });
}

test("a docked sheet with a top offset fills from there to the bottom, flush with the sides and rounded at the top", () => {
  useThemeKind("ios-glass");
  const tree = sheet({ docked: true, topOffset: 60, scroll: false });
  const [placement] = nodes(tree, "View");
  expect(styleOf(placement!)).toMatchObject({
    position: "absolute",
    left: 0,
    right: 0,
    top: 60,
    bottom: 0,
  });
  expect(styleOf(placement!).maxHeight).toBeUndefined();
  expect(styleOf(nodes(tree, "GlassView")[0]!)).toMatchObject({
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderBottomLeftRadius: 0,
  });
});

test("a sheet whose content scrolls itself has no scroll view and no fade, and gives the content the room", () => {
  useThemeKind("ios-glass");
  const own = sheet({ docked: true, topOffset: 60, scroll: false });
  expect(nodes(own, "ScrollView")).toHaveLength(0);
  expect(
    nodes(own, "View").filter((node) =>
      String(styleOf(node).experimental_backgroundImage).includes(
        "linear-gradient",
      ),
    ),
  ).toHaveLength(0);
  expect(styleOf(holderOf(own, "content")).flex).toBe(1);
  expect(nodes(sheet({}), "ScrollView")).toHaveLength(1);
});

test("a sheet can dim the screen behind it, and the dim closes it without a name for screen readers", () => {
  useThemeKind("ios-glass");
  const closed: string[] = [];
  const tree = sheet({
    dim: true,
    onClose: () => closed.push("closed"),
  }) as Node[];
  const [dim] = nodes(tree, "Pressable");
  expect(styleOf(dim!)).toMatchObject({
    position: "absolute",
    top: 0,
    bottom: 0,
    backgroundColor: env.theme.colors.scrim,
  });
  expect(dim?.props).toMatchObject({
    accessible: false,
    accessibilityElementsHidden: true,
  });
  (dim?.props.onPress as () => void)();
  expect(closed).toEqual(["closed"]);
  expect(nodes(sheet({}), "Pressable").length).toBe(1);
});

test("a sheet holds a corner control, such as Close, that stays while the content scrolls", () => {
  useThemeKind("ios-glass");
  const tree = sheet({
    docked: true,
    corner: createElement("View", { testID: "close" }),
  });
  expect(styleOf(holderOf(tree, "close"))).toMatchObject({
    position: "absolute",
    top: 8,
    right: 16,
  });
  const scroll = nodes(tree, "ScrollView")[0];
  expect(
    nodes(scroll, "View").some((node) => node.props.testID === "close"),
  ).toBe(false);
});

test("a section header can lead with a tint glyph, and a tinted row is a link", () => {
  useThemeKind("ios-glass");
  const header = draw(SectionHeader, { title: "Memories", icon: "memory" });
  expect(nodes(header, "Lucide:Sparkle")[0]?.props.color).toBe(
    env.theme.colors.tint,
  );
  expect(
    nodes(draw(SectionHeader, { title: "Messages" }), "Lucide:Sparkle"),
  ).toHaveLength(0);
  const link = draw(ListRow, {
    title: "View all messages…",
    tinted: true,
    chevron: true,
    onPress: noop,
  });
  expect(styleOf(nodes(link, "Text")[0]!).color).toBe(env.theme.colors.tint);
});

test("the sort icon is the design's Sort glyph, and the memory-history glyphs are named", () => {
  useThemeKind("ios-glass");
  expect(
    nodes(draw(Icon, { name: "sort" }), "Lucide:ArrowDownWideNarrow"),
  ).toHaveLength(1);
  expect(
    nodes(draw(Icon, { name: "replacedBy" }), "Lucide:CornerDownRight"),
  ).toHaveLength(1);
  expect(nodes(draw(Icon, { name: "space" }), "Lucide:Layers")).toHaveLength(1);
});
