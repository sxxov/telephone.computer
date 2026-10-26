import { expect, test } from "bun:test";
import {
  draw,
  env,
  nodes,
  pressable,
  styleOf,
  textAncestor,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { kitModule } from "./ui-kit.support";

// What Forward To asked of the kit (UL-21): a picker whose rows can all be off
// while what is picked for is not ready, a group chat's shape in the picker and
// its strip, a header whose content starts below the bar, and a link in the
// colour of the words around it. Rules, not looks.

const patterns = await kitModule("patterns/index.ts");
const SelectableList = patterns.SelectableList as Component;
const SelectedStrip = patterns.SelectedStrip as Component;
const ScreenHeader = (await kitModule("screens/index.ts"))
  .ScreenHeader as Component;
const LinkText = (await kitModule("controls/index.ts")).LinkText as Component;
const { SHAPE_PATHS } = (await kitModule("identity/shape/shapeArt.ts")) as {
  SHAPE_PATHS: Record<string, string>;
};

const noop = () => undefined;
const CHATS = [
  { key: "mum", name: "Mum", subtitle: "WhatsApp", kind: "person" },
  { key: "family", name: "Family", subtitle: "Group", kind: "group" },
];

function onPlatform(kind: "ios" | "android") {
  useThemeKind(kind);
  env.system.os = kind;
}

/** What the picker draws for its entry at `index`. */
function rowAt(tree: unknown, index: number): unknown {
  const list = nodes(tree, "FlashList")[0]?.props;
  const renderItem = list?.renderItem as (info: unknown) => unknown;
  return draw(
    () => renderItem({ item: (list?.data as unknown[])[index], index }),
    {},
  );
}

const picker = (over: r<Record<string, unknown>> = {}) => ({
  items: CHATS,
  selected: [],
  onChange: noop,
  max: 1,
  ...over,
});

test("`disabled` turns every row of the picker off, single or multiple, and rows are on without it", () => {
  onPlatform("ios");
  for (const max of [1, undefined]) {
    const on = draw(SelectableList, picker({ max }));
    expect(pressable(rowAt(on, 0), "Mum, WhatsApp").props.disabled).toBe(false);
    const off = draw(SelectableList, picker({ max, disabled: true }));
    expect(pressable(rowAt(off, 0), "Mum, WhatsApp").props.disabled).toBe(true);
    expect(pressable(rowAt(off, 1), "Family, Group").props.disabled).toBe(true);
  }
});

test("an item with `disabled` is listed but off, single or multiple, while the others stay on, and pressing it picks nothing", () => {
  onPlatform("ios");
  for (const max of [1, undefined]) {
    const picked: (readonly string[])[] = [];
    const items = [CHATS[0]!, { ...CHATS[1]!, disabled: true }];
    const tree = draw(
      SelectableList,
      picker({
        items,
        max,
        onChange: (next: readonly string[]) => picked.push(next),
      }),
    );
    expect(pressable(rowAt(tree, 0), "Mum, WhatsApp").props.disabled).toBe(
      false,
    );
    const off = pressable(rowAt(tree, 1), "Family, Group");
    expect(off.props.disabled).toBe(true);
    expect(picked).toEqual([]);
  }
});

test("the list redraws its rows when `disabled` changes, not only when the picks do", () => {
  onPlatform("ios");
  const a = nodes(draw(SelectableList, picker()), "FlashList")[0]?.props;
  const b = nodes(
    draw(SelectableList, picker({ disabled: true })),
    "FlashList",
  )[0]?.props;
  expect(a?.extraData).not.toEqual(b?.extraData);
});

test("a group chat takes the group's shape on Android, in the rows and in the picked strip; a person stays a circle; iOS is circles", () => {
  const cookie = (tree: unknown) =>
    nodes(tree, "Path").some(
      (node: r<Node>) => node.props.d === SHAPE_PATHS.cookie4Sided,
    );
  onPlatform("android");
  const list = draw(SelectableList, picker());
  expect([cookie(rowAt(list, 0)), cookie(rowAt(list, 1))]).toEqual([
    false,
    true,
  ]);
  const strip = (kind: "person" | "group") =>
    draw(SelectedStrip, {
      items: [{ key: "x", name: "Family", kind }],
      onRemove: noop,
    });
  expect([cookie(strip("person")), cookie(strip("group"))]).toEqual([
    false,
    true,
  ]);
  onPlatform("ios");
  expect(cookie(rowAt(draw(SelectableList, picker()), 1))).toBe(false);
});

test("with no bottom action the list still ends clear of the home indicator or navigation bar, and a bottom action keeps its own room", () => {
  onPlatform("ios");
  const room = (over: r<Record<string, unknown>>) =>
    (
      nodes(draw(SelectableList, picker(over)), "FlashList")[0]?.props
        .contentContainerStyle as { paddingBottom: number }
    ).paddingBottom;
  const section = env.theme.layout.section;
  expect(room({})).toBe(env.insets.bottom + section);
  expect(
    room({ action: { primary: { label: "Forward", onPress: noop } } }),
  ).toBeGreaterThanOrEqual(env.insets.bottom + section);
});

/** The options a header gave its route. */
function barOf(tree: unknown): Record<string, unknown> {
  return Object.assign(
    {},
    ...nodes(tree, "Stack.Screen").map(
      (node: r<Node>) => node.props.options as Record<string, unknown>,
    ),
  ) as Record<string, unknown>;
}

test("`opaque`: on iOS the bar is not transparent and the content starts below it; by default content scrolls under a transparent bar; Android is the same either way", () => {
  onPlatform("ios");
  const under = barOf(
    draw(ScreenHeader, { title: "Forward To", display: "inline" }),
  );
  expect(under).toMatchObject({
    headerTransparent: true,
    scrollEdgeEffects: { top: "automatic" },
  });
  const below = barOf(
    draw(ScreenHeader, {
      title: "Forward To",
      display: "inline",
      opaque: true,
    }),
  );
  expect(below).toMatchObject({
    title: "Forward To",
    headerTransparent: false,
  });
  expect(below.scrollEdgeEffects).toBeUndefined();
  onPlatform("android");
  const header = { title: "Forward To", display: "inline" };
  expect(barOf(draw(ScreenHeader, { ...header, opaque: true }))).toEqual(
    barOf(draw(ScreenHeader, header)),
  );
  onPlatform("ios");
});

test("a link takes the accent, or with tone `text` the colour of the words around it; its label, long press and tap work inside prose and alone", () => {
  onPlatform("ios");
  const pressed: string[] = [];
  const props = {
    label: "example.com",
    onPress: () => pressed.push("tap"),
    onLongPress: () => pressed.push("long"),
    accessibilityLabel: "Open example.com",
  };
  textAncestor._currentValue = true;
  const accent = draw(LinkText, props);
  const plain = draw(LinkText, { ...props, tone: "text" });
  textAncestor._currentValue = false;
  const [accented] = nodes(accent, "Text");
  const [inherited] = nodes(plain, "Text");
  expect(styleOf(accented!)).toMatchObject({
    color: env.theme.color.accent.fill,
    textDecorationLine: "underline",
  });
  expect(styleOf(inherited!)).toEqual({ textDecorationLine: "underline" });
  for (const link of [accented!, inherited!]) {
    expect(link.props.accessibilityLabel).toBe("Open example.com");
    (link.props.onPress as () => void)();
    (link.props.onLongPress as () => void)();
  }
  const alone = nodes(draw(LinkText, props), "Pressable")[0];
  expect(alone?.props.accessibilityLabel).toBe("Open example.com");
  (alone?.props.onPress as () => void)();
  (alone?.props.onLongPress as () => void)();
  expect(pressed).toEqual(["tap", "long", "tap", "long", "tap", "long"]);
});
