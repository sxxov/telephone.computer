import { expect, test } from "bun:test";
import {
  createElement,
  decorations,
  draw,
  env,
  load,
  nodes,
  symbols,
  pressable,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
  type Node,
} from "./ui.support";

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
  expect(styleOf(nodes(android, "View")[0]!).backgroundColor).toBe("#E5E5E5");
  expect(styleOf(nodes(android, "Text")[0]!).color).toBe("#171717");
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
  expect(symbols(header, "memory")[0]?.props.tintColor).toBe(
    env.theme.colors.tint,
  );
  expect(
    symbols(draw(SectionHeader, { title: "Messages" }), "memory"),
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
  expect(symbols(draw(Icon, { name: "sort" }), "sort")).toHaveLength(1);
  expect(
    symbols(draw(Icon, { name: "replacedBy" }), "replacedBy"),
  ).toHaveLength(1);
  expect(symbols(draw(Icon, { name: "space" }), "space")).toHaveLength(1);
});
