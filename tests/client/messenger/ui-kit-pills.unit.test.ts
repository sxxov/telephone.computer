import { expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  createElement,
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  pressable,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { swiftScroll } from "./ui-native.support";
import { iosStyleOf } from "./ui-kit.support";
import { warmRoles } from "./ui-glyph.support";

// The kit's pills, switch and bar actions (ui-library.md §7.2): Chip and
// ChipBar (§0 R-7; R3-15, R3-58), Switch, and useBarActions with the back
// rule (§0 R-8).

const Chip = await load("controls/index.ts", "Chip");
const ChipBar = await load("controls/index.ts", "ChipBar");
const Switch = await load("controls/index.ts", "Switch");
const useBarActions = await load("controls/index.ts", "useBarActions");
const Surface = await load("primitives/Surface.tsx", "Surface");
const useBar = (await load(
  "shell/ShellStack.tsx",
  "useBar",
)) as unknown as () => Record<string, Record<string, unknown>>;

const noop = () => undefined;

/** Draws on a platform, with the Android symbols already drawn. */
async function drawOn(
  kind: ThemeKind,
  component: Component,
  props: r<Record<string, unknown>>,
): Promise<unknown> {
  useThemeKind(kind);
  env.system.os = kind.startsWith("android") ? "android" : "ios";
  if (env.system.os === "android") {
    const names = [
      "add",
      "close",
      "trash",
      "home",
      "more",
      "remove",
      "check",
      "share",
      "search",
      "back",
    ];
    await warmRoles(names, env.theme.color.text.primary);
    // An entry's remove mark is drawn in the secondary grey.
    await warmRoles(["remove"], env.theme.color.text.secondary);
  }
  const tree = draw(component, props);
  env.system.os = "ios";
  return tree;
}

const style = (node: r<Node> | undefined) =>
  node === undefined ? undefined : modifierOf(node, "buttonStyle").style;

/** The fill a pill's frame draws on iOS: its colour, flat; a pill with glass under it (AD1-1) is a failure. */
const iosFill = (node: r<Node> | undefined) => {
  const modifiers = modifiersOf(node!);
  const fill = modifiers.find((m) => m.$type === "background")?.style;
  return modifiers.some((m) => m.$type === "glassEffect")
    ? { glass: fill }
    : { flat: fill };
};

test("Chip: a fact is a label, with no host and no container: its words and glyph in the secondary grey (AD0-7)", async () => {
  for (const kind of ["ios", "android"] as const) {
    const tree = await drawOn(kind, Chip, { label: "Yours", icon: "person" });
    expect(nodes(tree, "SwiftHost")).toHaveLength(0);
    expect(nodes(tree, "ComposeHost")).toHaveLength(0);
    expect(text(tree)).toBe("Yours");
    for (const node of everyNode(tree))
      expect(styleOf(node).backgroundColor).toBeUndefined();
  }
});

test("Chip: a pill's quiet fill is the inset tone of the surface it sits on, so in a sheet it takes the modal pair's", async () => {
  for (const kind of ["ios", "ios-dark", "android", "android-dark"] as const) {
    useThemeKind(kind);
    const { surface } = env.theme.color;
    const android = kind.startsWith("android");
    const fillOn = async (context: "modal" | undefined) => {
      const tree = await drawOn(kind, Surface, {
        level: "base",
        ...(context === undefined ? {} : { context }),
        children: createElement(Chip, {
          label: "Work",
          selected: false,
          onPress: noop,
        }),
      });
      if (android) return nodes(tree, "ChipView")[0]?.props.containerColor;
      return iosFill(nodes(tree, "HStack")[0]).flat;
    };
    expect(await fillOn(undefined)).toBe(surface.screen.inset);
    expect(await fillOn("modal")).toBe(surface.modal.inset);
  }
});

test("Chip: the chosen filter is the flat accent; the others are the flat quiet fill; no pill draws glass, a rim or a shadow (R-7, AD0-3, AD0-22, AD1-1)", async () => {
  const chosen = { label: "Work", selected: true, onPress: noop };
  const ios = await drawOn("ios", Chip, chosen);
  const [button] = nodes(ios, "SwiftButton");
  expect(style(button)).toBe("plain");
  expect(modifierOf(button!, "accessibilityAddTraits").traits).toEqual([
    "isSelected",
  ]);
  expect(iosFill(nodes(ios, "HStack")[0])).toEqual({
    flat: env.theme.color.accent.fill,
  });
  expect(modifierOf(nodes(ios, "SwiftText")[0]!, "foregroundStyle").style).toBe(
    env.theme.color.text.onAccent,
  );
  const quiet = await drawOn("ios", Chip, { ...chosen, selected: false });
  expect(iosFill(nodes(quiet, "HStack")[0])).toEqual({
    flat: env.theme.color.surface.screen.inset,
  });
  // Android: the module's pill-shaped chip, the chosen one in the accent, an unchosen one a quiet fill with no outline.
  const [filter] = nodes(await drawOn("android", Chip, chosen), "ChipView");
  expect(filter?.props).toMatchObject({
    label: "Work",
    selected: true,
    selectedContainerColor: env.theme.color.accent.fill,
    selectedContentColor: env.theme.color.text.onAccent,
    contentColor: env.theme.color.text.primary,
    containerColor: env.theme.color.surface.screen.inset,
  });
  const [unchosen] = nodes(
    await drawOn("android", Chip, { ...chosen, selected: false }),
    "ChipView",
  );
  expect(unchosen?.props.selected).toBe(false);
});

test("Chip: a small action is the small secondary Button, so Clear is one control, red with its glyph (R3-58, AD0-5)", async () => {
  const clear = {
    label: "Clear",
    icon: "trash",
    tone: "destructive",
    onPress: noop,
  };
  const ios = await drawOn("ios", Chip, clear);
  const [button] = nodes(ios, "SwiftButton");
  expect(button?.props.role).toBe("destructive");
  expect(iosStyleOf(button)).toBe("quiet");
  expect(modifierOf(nodes(ios, "HStack")[0]!, "frame").minHeight).toBe(
    env.theme.size.control.button.small,
  );
  expect(nodes(ios, "SwiftImage")[0]?.props.systemName).toBe(ICONS.trash.ios);
  expect(modifierOf(nodes(ios, "SwiftText")[0]!, "foregroundStyle").style).toBe(
    env.theme.color.status.destructive,
  );
  const [view] = nodes(await drawOn("android", Chip, clear), "ButtonView");
  expect(view?.props).toMatchObject({
    label: "Clear",
    variant: "tonal",
    size: "xsmall",
    contentColor: env.theme.color.status.destructive,
    // A tint of the red, never the inset grey: that is darker than a white row in light and lighter than a dark one in dark (T14).
    containerColor: env.theme.color.status.destructiveWash,
  });
  expect(
    nodes(await drawOn("android", Chip, clear), "AssistChip"),
  ).toHaveLength(0);
});

test("Chip: an entry's remove mark sits inside the pill, is its own button, and is named for what it removes (AD0-24, AD0-101)", async () => {
  const removed: string[] = [];
  const entry = {
    label: "Mei",
    onPress: noop,
    onRemove: () => removed.push("Mei"),
  };
  const ios = await drawOn("ios", Chip, entry);
  const buttons = nodes(ios, "SwiftButton");
  expect(buttons).toHaveLength(2);
  // One flat pill holds both: the words and the mark.
  const [pill] = nodes(ios, "HStack");
  expect(nodes(pill, "SwiftButton")).toHaveLength(2);
  expect(iosFill(pill).flat).toBe(env.theme.color.surface.screen.inset);
  expect(modifierOf(buttons[1]!, "accessibilityLabel").label).toBe(
    "Remove Mei",
  );
  expect(nodes(buttons[1], "SwiftImage")[0]?.props.systemName).toBe(
    ICONS.remove.ios,
  );
  (buttons[1]?.props.onPress as () => void)();
  const android = await drawOn("android", Chip, entry);
  // A pill like every chip: full corners, the quiet fill, no outline; the mark the chip's height, inside it.
  const [surface] = nodes(android, "ComposeSurface");
  expect(surface?.props.shape).toEqual({ shape: "pill" });
  expect(surface?.props.color).toBe(env.theme.color.surface.screen.inset);
  expect(surface?.props.border).toBeUndefined();
  const [mark] = nodes(surface, "ComposeIcon");
  expect(modifierOf(mark!, "semantics").contentDescription).toBe("Remove Mei");
  (modifierOf(mark!, "clickable").eventListener as () => void)();
  expect(removed).toEqual(["Mei", "Mei"]);
  // An entry with a kind (the composer's attachment) leads with its glyph, as on iOS (AD0-111).
  const attached = await drawOn("android", Chip, { ...entry, icon: "home" });
  expect(
    nodes(nodes(attached, "ComposeSurface")[0], "ComposeIcon"),
  ).toHaveLength(2);
});

const SPACES = [
  { key: "all", label: "All", count: 12 },
  { key: "work", label: "Work", count: 0 },
  { key: "family", label: "Family", icon: "home" },
];

test("ChipBar on iOS: one host, a sideways scroll of flat pills, unclipped, the add pill last", async () => {
  const chosen: string[] = [];
  const tree = await drawOn("ios", ChipBar, {
    items: SPACES,
    selected: "work",
    onChange: (key: string) => chosen.push(key),
    add: { label: "New Space", onPress: noop },
    accessibilityLabel: "Spaces",
  });
  expect(nodes(tree, "SwiftHost")).toHaveLength(1);
  const [scroll] = nodes(tree, "SwiftScrollView");
  expect(scroll?.props).toMatchObject({
    axes: "horizontal",
    showsIndicators: false,
  });
  expect(modifiersOf(scroll!).map((m) => m.$type)).toContain(
    "scrollClipDisabled",
  );
  expect(nodes(tree, "GlassEffectContainer")).toHaveLength(0);
  const buttons = nodes(tree, "SwiftButton");
  // A count follows its label in the quieter grey (AD0-38); the chosen pill is the flat accent.
  expect(buttons.map((b) => modifierOf(b, "accessibilityLabel").label)).toEqual(
    ["All, 12 unread", "Work", "Family", "New Space"],
  );
  const words = nodes(buttons[0], "SwiftText");
  expect(words.map((word) => text(word))).toEqual(["All", "12"]);
  expect(modifierOf(words[1]!, "foregroundStyle").style).toBe(
    env.theme.color.text.secondary,
  );
  expect(
    buttons.slice(0, 3).map((b) => iosFill(nodes(b, "HStack")[0])),
  ).toEqual([
    { flat: env.theme.color.surface.screen.inset },
    { flat: env.theme.color.accent.fill },
    { flat: env.theme.color.surface.screen.inset },
  ]);
  // The add pill: a circle of the pills' height in an unchosen pill's flat fill (AD0-23).
  const [plus] = nodes(buttons[3], "SwiftImage");
  expect(modifierOf(plus!, "frame")).toMatchObject({
    width: env.theme.size.control.chip,
    height: env.theme.size.control.chip,
  });
  expect(modifierOf(plus!, "background")).toMatchObject({
    style: env.theme.color.surface.screen.inset,
    extra: { shape: "circle" },
  });
  expect(modifiersOf(plus!).map((m) => m.$type)).not.toContain("glassEffect");
  (buttons[2]?.props.onPress as () => void)();
  expect(chosen).toEqual(["family"]);
});

test("ChipBar on iOS: while pills run past its trailing edge that edge fades into its surface, and the fade ends with the bar (AD3-9)", () => {
  useThemeKind("ios");
  const bar = mount(ChipBar, {
    items: SPACES,
    selected: "work",
    onChange: noop,
    accessibilityLabel: "Spaces",
  });
  // The fade is a stack of bands of the surface's colour, over the bar's last 16 pt, taking no touches.
  const fade = (tree: unknown) =>
    nodes(tree, "View").find((node) => node.props.pointerEvents === "none");
  expect(fade(bar.tree)).toBeUndefined();
  const scroll = (contentOffsetX: number, contentWidth = 700) => {
    swiftScroll.listener?.({
      contentOffsetX,
      contentWidth,
      containerWidth: 402,
    });
    bar.flush();
  };
  // Pills run on past the edge: the fade, wherever the edge falls among them.
  scroll(0);
  const shown = fade(bar.tree);
  expect(shown).toBeDefined();
  expect(styleOf(shown!)).toMatchObject({
    position: "absolute",
    right: 0,
    width: env.theme.layout.chipBarEndFade,
  });
  // The first View is the fade itself; the rest are its bands.
  const bands = nodes(shown, "View").slice(1).map(styleOf);
  expect(bands).toHaveLength(env.theme.spacing[4] / env.theme.spacing[0.5]);
  expect(
    bands.every(
      (band) => band.backgroundColor === env.theme.color.surface.screen.base,
    ),
  ).toBe(true);
  // Opacity rises toward the edge.
  const opacities = bands.map((band) => band.opacity as number);
  expect(opacities).toEqual([...opacities].sort((a, b) => a - b));
  expect(opacities[0]).toBeLessThan(0.2);
  expect(opacities.at(-1)).toBeGreaterThan(0.9);
  // Scrolled to the end, or a bar whose pills all fit, there is nothing more to scroll to.
  scroll(298);
  expect(fade(bar.tree)).toBeUndefined();
  scroll(0, 402);
  expect(fade(bar.tree)).toBeUndefined();
});

test("ChipBar on Android: the trailing edge fades into the surface only while pills lie beyond it, by how far they do, and the row ends in the page's own margin (AD3-9)", () => {
  useThemeKind("android");
  const bar = mount(ChipBar, {
    items: SPACES,
    selected: "work",
    onChange: noop,
    accessibilityLabel: "Spaces",
  });
  const fade = () =>
    nodes(bar.tree, "Animated.View").find(
      (node) => node.props.pointerEvents === "none",
    );
  const opacityOf = () => {
    const opacity = styleOf(fade()!).opacity;
    return typeof opacity === "number"
      ? opacity
      : (opacity as { current: number }).current;
  };
  const measure = (layout: number, content: number) => {
    const [scroll] = nodes(bar.tree, "ScrollView");
    (scroll!.props.onLayout as (event: unknown) => void)({
      nativeEvent: { layout: { width: layout } },
    });
    (scroll!.props.onContentSizeChange as (width: number) => void)(content);
    bar.flush();
  };
  // Not measured yet, or a bar whose pills all fit: nothing lies beyond the edge, so nothing fades.
  expect(opacityOf()).toBe(0);
  measure(402, 402);
  expect(opacityOf()).toBe(0);
  // Pills run on past the edge: whole at rest, and it follows the distance left, over the fade's own length.
  measure(402, 700);
  expect(opacityOf()).toBe(1);
  const range = 700 - 402;
  const opacity = styleOf(fade()!).opacity as {
    interpolation: { inputRange: number[]; outputRange: number[] };
  };
  expect(opacity.interpolation).toMatchObject({
    inputRange: [range - env.theme.layout.chipBarEndFade, range],
    outputRange: [1, 0],
  });
  // 56 dp of bands of the surface's colour at the trailing edge, rising toward it, taking no touches.
  const shown = fade()!;
  expect(styleOf(shown)).toMatchObject({ position: "absolute", right: 0 });
  expect(styleOf(shown).width).toBe(env.theme.layout.chipBarEndFade);
  const bands = nodes(shown, "View").slice(1).map(styleOf);
  expect(bands).toHaveLength(
    env.theme.layout.chipBarEndFade / env.theme.spacing[0.5],
  );
  expect(
    bands.every(
      (band) => band.backgroundColor === env.theme.color.surface.screen.base,
    ),
  ).toBe(true);
  const opacities = bands.map((band) => band.opacity as number);
  expect(opacities).toEqual([...opacities].sort((a, b) => a - b));
  // The row ends in the page's own margin, as it starts (not in an inset as long as the fade).
  const [scroll] = nodes(bar.tree, "ScrollView");
  expect(scroll!.props.contentContainerStyle).toMatchObject({
    paddingHorizontal: env.theme.spacing[4],
  });
});

test("ChipBar on Android: a sideways scroll view of Compose filter chips, one host each, the add button last", async () => {
  const chosen: string[] = [];
  const tree = await drawOn("android", ChipBar, {
    items: SPACES,
    selected: "all",
    onChange: (key: string) => chosen.push(key),
    add: { label: "New Space", onPress: noop },
    accessibilityLabel: "Spaces",
  });
  // Each chip and the add button in a host of its own, in a scroll view that reports its position.
  expect(nodes(tree, "ComposeHost")).toHaveLength(SPACES.length + 1);
  const [scroll] = nodes(tree, "ScrollView");
  expect(scroll?.props.horizontal).toBe(true);
  const chips = nodes(tree, "ChipView");
  expect(chips.map((chip) => chip.props.selected)).toEqual([
    true,
    false,
    false,
  ]);
  // The count has a slot of its own in a quieter tone (AD0-38), not a word of the name.
  expect(chips[0]?.props).toMatchObject({
    label: "All",
    count: "12",
    // The chosen pill's count is the accent's quieter ink.
    countColor: env.theme.color.text.onAccentSecondary,
  });
  expect(chips[1]?.props.countColor).toBe(env.theme.color.text.secondary);
  // The add button: a tonal circle of the chips' height in their quiet fill, no outline (AD0-23).
  const [add] = nodes(tree, "IconButtonView");
  expect(add?.props).toMatchObject({
    description: "New Space",
    variant: "tonal",
    size: "xsmall",
    containerColor: env.theme.color.surface.screen.inset,
  });
  (chips[1]?.props.onChipPress as () => void)();
  expect(chosen).toEqual(["work"]);
});

test("ChipBar claims a sideways drag, so it is never the page's swipe between Spaces", async () => {
  const tree = (await drawOn("ios", ChipBar, {
    items: SPACES,
    selected: "all",
    onChange: noop,
    accessibilityLabel: "Spaces",
  })) as Node;
  expect((tree.props.onMoveShouldSetResponder as () => boolean)()).toBe(true);
  expect(tree.props.accessibilityLabel).toBe("Spaces");
});

test("Switch: the system toggle on iOS, label read but not drawn; Material's switch on Android in a seeded host", async () => {
  const changed: boolean[] = [];
  const props = {
    value: true,
    onChange: (on: boolean) => changed.push(on),
    accessibilityLabel: "Sync",
  };
  const ios = await drawOn("ios", Switch, props);
  const [toggle] = nodes(ios, "Toggle");
  expect(toggle?.props).toMatchObject({ isOn: true, label: "Sync" });
  expect(modifiersOf(toggle!).map((m) => m.$type)).toContain("labelsHidden");
  // No tint: the system's own green (C135).
  expect(modifiersOf(toggle!).map((m) => m.$type)).not.toContain("tint");
  (toggle?.props.onIsOnChange as (on: boolean) => void)(false);
  const android = await drawOn("android", Switch, { ...props, disabled: true });
  expect(nodes(android, "ComposeHost")[0]?.props.seedColor).toBe(
    env.theme.seed,
  );
  const [material] = nodes(android, "ComposeSwitch");
  expect(material?.props.enabled).toBe(false);
  expect(modifierOf(material!, "semantics").contentDescription).toBe("Sync");
  (material?.props.onCheckedChange as (on: boolean) => void)(true);
  expect(changed).toEqual([false, true]);
});

const Bar: Component = (props) => useBarActions(props);

const MENU = {
  accessibilityLabel: "More options",
  items: [
    { key: "newest", label: "Newest first", selected: true, group: "sort" },
    { key: "oldest", label: "Oldest first", selected: false, group: "sort" },
    { key: "share", label: "Share", icon: "share" },
    { key: "off", label: "Restore", disabled: true },
    { key: "leave", label: "Leave Space", tone: "destructive" },
  ],
};

test("bar actions on iOS: the close preset, a word kept apart from a glyph, one prominent Done, the menu's items as its direct children", async () => {
  const chosen: string[] = [];
  const tree = await drawOn("ios", Bar, {
    close: noop,
    trailing: [
      { label: "Search", icon: "search", onPress: noop },
      { label: "Done", emphasis: "primary", onPress: noop },
    ],
    menu: { ...MENU, onSelect: (key: string) => chosen.push(key) },
  });
  const [left, right] = nodes(tree, "Stack.Toolbar");
  expect(left?.props.placement).toBe("left");
  expect(nodes(left, "Stack.Toolbar.Button")[0]?.props).toMatchObject({
    icon: ICONS.close.ios,
    accessibilityLabel: "Close",
  });
  const items = (right?.props.children as unknown[])
    .flat()
    .filter(Boolean) as Node[];
  expect(items.map((item) => item.type)).toEqual([
    "Stack.Toolbar.Button",
    "Stack.Toolbar.Spacer",
    "Stack.Toolbar.Button",
    "Stack.Toolbar.Menu",
  ]);
  expect(items[2]?.props).toMatchObject({
    variant: "prominent",
    children: "Done",
  });
  const menu = items[3]!;
  const children = menu.props.children as Node[];
  // The picked group is one inline section; every item is a direct child the toolbar reads.
  expect(children.map((child) => child.type)).toEqual([
    "Stack.Toolbar.Menu",
    "Stack.Toolbar.MenuAction",
    "Stack.Toolbar.MenuAction",
    "Stack.Toolbar.MenuAction",
  ]);
  const group = children[0]!;
  expect(group.props.inline).toBe(true);
  expect(
    (group.props.children as Node[]).map((item) => item.props.isOn),
  ).toEqual([true, false]);
  expect(children[1]?.props.icon).toBe(ICONS.share.ios);
  expect(children[2]?.props.disabled).toBe(true);
  expect(children[3]?.props.destructive).toBe(true);
  (children[3]?.props.onPress as () => void)();
  expect(chosen).toEqual(["leave"]);
});

test("bar actions on Android: M3's menu with glyphs, checks, red items, groups and a dimmed disabled item", async () => {
  const chosen: string[] = [];
  const tree = await drawOn("android", Bar, {
    leading: { label: "Edit", onPress: noop },
    menu: { ...MENU, onSelect: (key: string) => chosen.push(key) },
  });
  expect(nodes(nodes(tree, "Stack.Toolbar")[0], "TextButton")).toHaveLength(1);
  const [menu] = nodes(tree, "MenuButtonView");
  const items = menu?.props.items as Record<string, unknown>[];
  expect(
    items.map((item) => [
      item.key,
      item.checked,
      item.destructive,
      item.group,
      item.disabled,
    ]),
  ).toEqual([
    ["newest", true, undefined, "sort", undefined],
    ["oldest", false, undefined, "sort", undefined],
    ["share", undefined, undefined, undefined, undefined],
    ["off", undefined, undefined, undefined, true],
    ["leave", undefined, true, undefined, undefined],
  ]);
  expect(String(items[2]?.icon)).toContain(ICONS.share.android);
  // The module draws the disabled item dimmed and reports no choice of it.
  const choose = menu?.props.onItemChosen as (event: unknown) => void;
  choose({ nativeEvent: { key: "share" } });
  expect(chosen).toEqual(["share"]);
});

test("on Android a leading glyph (a page's own back, the close preset) sits where the system back sits: at the start of its 48 dp target, named and pressed as the action", async () => {
  for (const options of [
    { leading: { label: "Back", icon: "back" } },
    { close: true },
  ] as const) {
    const pressed: string[] = [];
    const press = () => pressed.push("pressed");
    const tree = await drawOn("android", Bar, {
      ...("close" in options
        ? { close: press }
        : { leading: { ...options.leading, onPress: press } }),
    });
    const [left] = nodes(tree, "Stack.Toolbar").filter(
      (node: r<Node>) => node.props.placement === "left",
    );
    // Not an icon button, whose glyph sits in the middle of its target, 12 dp in from the system back's.
    expect(nodes(left, "IconButton")).toHaveLength(0);
    const [target] = nodes(left, "Box");
    expect(target?.props.contentAlignment).toBe("centerStart");
    expect(modifierOf(target!, "size")).toMatchObject({
      width: env.theme.size.hit,
      height: env.theme.size.hit,
    });
    expect(modifierOf(target!, "semantics").contentDescription).toBe(
      "close" in options ? "Close" : "Back",
    );
    expect(nodes(target, "ComposeIcon")[0]?.props.size).toBe(24);
    (modifierOf(target!, "clickable").eventListener as () => void)();
    expect(pressed).toEqual(["pressed"]);
  }
  // A word on the leading side stays Material's text button.
  const word = await drawOn("android", Bar, {
    leading: { label: "Edit", onPress: noop },
  });
  expect(nodes(word, "Box")).toHaveLength(0);
  expect(nodes(word, "TextButton")).toHaveLength(1);
});

test("the back rule: a page with a large title has the chevron alone on iOS (R-8)", () => {
  useThemeKind("ios");
  const Options: Component = () => useBar();
  const ios = draw(Options, {}) as Record<string, Record<string, unknown>>;
  expect(ios.largeTitle?.headerBackButtonDisplayMode).toBe("minimal");
  expect(ios.standard?.headerBackButtonDisplayMode).toBeUndefined();
  useThemeKind("android");
  const android = draw(Options, {}) as Record<string, Record<string, unknown>>;
  expect(android.largeTitle).toEqual({});
});

test("the bar's leading action can be the person's avatar: a round button in the platform's target, sitting in the same system glass circle as the bar's other buttons on iOS (AD0-87)", async () => {
  for (const [kind, size] of [
    ["ios", 44],
    ["android", 32],
  ] as const) {
    const pressed: string[] = [];
    const tree = await drawOn(kind, Bar, {
      leading: {
        label: "Settings",
        avatar: { name: "Aisha Rahman", seed: "user-1" },
        onPress: () => pressed.push("settings"),
      },
    });
    const [left] = nodes(tree, "Stack.Toolbar").filter(
      (node: r<Node>) => node.props.placement === "left",
    );
    const [item] = nodes(left, "Stack.Toolbar.View");
    // The system's shared glass stays behind it: the bar's two corners are one treatment.
    expect(item?.props.hidesSharedBackground).toBeUndefined();
    expect(text(item)).toBe("AR");
    const avatar = nodes(item, "View").find(
      (node: r<Node>) => styleOf(node).width === size,
    );
    expect(avatar).toBeDefined();
    (pressable(item, "Settings").props.onPress as () => void)();
    expect(pressed).toEqual(["settings"]);
  }
  env.system.os = "ios";
});
