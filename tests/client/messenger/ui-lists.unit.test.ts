import { expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  createElement,
  decorations,
  draw,
  env,
  iconNames,
  load,
  modifierOf,
  modifiersOf,
  mount,
  nodes,
  symbols,
  pressable,
  pressedStyle,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";

const ListGroup = await load("components/ListGroup.tsx", "ListGroup");
const ListRow = await load("components/ListRow.tsx", "ListRow");
const SectionHeader = await load(
  "components/SectionHeader.tsx",
  "SectionHeader",
);
const ToggleRow = await load("components/ToggleRow.tsx", "ToggleRow");
const TabCarousel = await load("components/TabCarousel.tsx", "TabCarousel");
const BottomSheet = await load("components/BottomSheet.tsx", "BottomSheet");

const noop = () => undefined;
const row = (title: string) =>
  createElement(ListRow as never, { title, onPress: noop });

test("on iOS a group is one rounded surface with hairlines between rows, inset to the text, and no borders", () => {
  useThemeKind("ios");
  const tree = draw(ListGroup, {
    inset: "icon",
    children: [row("WhatsApp"), row("Instagram"), row("Messenger")],
  });
  const [, surface] = nodes(tree, "View");
  expect(styleOf(surface!)).toMatchObject({
    backgroundColor: env.theme.colors.surface,
    overflow: "hidden",
  });
  expect(styleOf(surface!).borderRadius).toBe(18);
  const separators = nodes(tree, "View").filter(
    (node) =>
      styleOf(node).height === 1 && styleOf(node).position === "absolute",
  );
  expect(separators).toHaveLength(2);
  expect(separators.map((node) => styleOf(node).left)).toEqual([60, 60]);
  expect(styleOf(separators[0]!).backgroundColor).toBe(
    env.theme.colors.separator,
  );
  expect(decorations(tree)).toEqual([]);
});

test("a group's separators start where its leading element ends", () => {
  useThemeKind("ios");
  const left = (inset: string) =>
    styleOf(
      nodes(
        draw(ListGroup, { inset, children: [row("a"), row("b")] }),
        "View",
      ).find((node) => styleOf(node).height === 1)!,
    ).left;
  expect([left("none"), left("icon"), left("app"), left("avatar")]).toEqual([
    16, 60, 74, 80,
  ]);
});

test("on Android each row is its own tonal segment, rounded at the group's ends, with no dividers", () => {
  useThemeKind("android");
  const tree = draw(ListGroup, {
    children: [row("a"), row("b"), row("c")],
  });
  const [, stack] = nodes(tree, "View");
  expect(styleOf(stack!).gap).toBe(2);
  const segments = nodes(tree, "View").filter(
    (node) => styleOf(node).backgroundColor === env.theme.colors.surface,
  );
  expect(segments).toHaveLength(3);
  expect(
    segments.map((node) => {
      const style = styleOf(node);
      return [style.borderTopLeftRadius, style.borderBottomLeftRadius];
    }),
  ).toEqual([
    [16, 4],
    [4, 4],
    [4, 16],
  ]);
  expect(
    nodes(tree, "View").filter((node) => styleOf(node).height === 1),
  ).toHaveLength(0);
});

test("a group can carry a caption below it", () => {
  useThemeKind("ios");
  const tree = draw(ListGroup, {
    footer: "Options follow WhatsApp.",
    children: row("a"),
  });
  expect(text(tree)).toContain("Options follow WhatsApp.");
});

test("a pressable row is a button named by its title, subtitle and value, with a 44 pt minimum", () => {
  useThemeKind("ios");
  const pressed: string[] = [];
  const tree = draw(ListRow, {
    title: "WhatsApp",
    subtitle: "+60 12-345 6789",
    value: "Linked",
    chevron: true,
    onPress: () => pressed.push("open"),
  });
  const [button] = nodes(tree, "Pressable");
  expect(button?.props).toMatchObject({
    accessibilityRole: "button",
    accessibilityLabel: "WhatsApp, +60 12-345 6789, Linked",
    accessibilityState: { disabled: false },
  });
  expect(touchHeight(button!)).toBeGreaterThanOrEqual(44);
  expect(symbols(tree, "forward")).toHaveLength(1);
  (button?.props.onPress as () => void)();
  expect(pressed).toEqual(["open"]);
});

test("a row can name itself for screen readers, be destructive, or be disabled", () => {
  useThemeKind("ios");
  const tree = draw(ListRow, {
    title: "Delete account",
    destructive: true,
    accessibilityLabel: "Delete your account",
    accessibilityHint: "Asks you to confirm",
    onPress: noop,
  });
  expect(nodes(tree, "Pressable")[0]?.props).toMatchObject({
    accessibilityLabel: "Delete your account",
    accessibilityHint: "Asks you to confirm",
  });
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe(
    env.theme.colors.destructive,
  );
  const off = draw(ListRow, { title: "Mute", disabled: true, onPress: noop });
  expect(nodes(off, "Pressable")[0]?.props).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true },
  });
});

test("a pressed row shows a highlight behind it on iOS instead of dimming, and ripples on Android", () => {
  useThemeKind("ios");
  const ios = nodes(
    draw(ListRow, { title: "WhatsApp", onPress: noop }),
    "Pressable",
  )[0]!;
  expect(styleOf(ios).backgroundColor).toBeUndefined();
  expect(pressedStyle(ios)).toMatchObject({
    backgroundColor: env.theme.tokens.pressed,
  });
  expect(pressedStyle(ios).opacity).toBeUndefined();
  expect(ios.props.android_ripple).toBeUndefined();
  for (const kind of ["android", "android-dark"] as const) {
    useThemeKind(kind);
    const android = nodes(
      draw(ListRow, { title: "WhatsApp", onPress: noop }),
      "Pressable",
    )[0]!;
    expect(pressedStyle(android)).toEqual({
      minHeight: 56,
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      paddingHorizontal: 16,
      paddingVertical: 8,
    });
    expect(android.props.android_ripple).toEqual({
      color: env.theme.tokens.pressed,
    });
  }
});

test("an information row is read as one element unless it holds its own control", () => {
  useThemeKind("ios");
  const info = draw(ListRow, { title: "Messages", value: "On" });
  expect(nodes(info, "Pressable")).toHaveLength(0);
  expect(nodes(info, "View")[0]?.props).toMatchObject({
    accessible: true,
    accessibilityLabel: "Messages, On",
  });
  const withButton = draw(ListRow, {
    title: "iPhone 17",
    trailing: createElement("Pressable", { accessibilityLabel: "Revoke" }),
  });
  expect(nodes(withButton, "View")[0]?.props.accessible).toBe(false);
});

test("a section header keeps the caller's casing and is announced as a heading", () => {
  useThemeKind("ios");
  const tree = draw(SectionHeader, { title: "Chat apps" });
  expect(text(tree)).toBe("Chat apps");
  const [title] = nodes(tree, "Text");
  expect(title?.props.accessibilityRole).toBe("header");
  expect(styleOf(title!)).toMatchObject({ fontSize: 17, fontWeight: "600" });
  expect(styleOf(title!).textTransform).toBeUndefined();
  useThemeKind("android");
  expect(
    styleOf(nodes(draw(SectionHeader, { title: "Chat apps" }), "Text")[0]!),
  ).toMatchObject({ fontSize: 14, color: "#4A4A4A" });
});

test("a toggle row hands the native switch its label and value, and no tint on iOS so the switch keeps the system's colour (C135)", () => {
  useThemeKind("ios");
  const changes: boolean[] = [];
  const tree = draw(ToggleRow, {
    label: "Show sender and message preview",
    value: true,
    onValueChange: (value: boolean) => changes.push(value),
  });
  const [host] = nodes(tree, "Host");
  expect(host?.props).toMatchObject({ colorScheme: "light" });
  expect(host?.props).not.toHaveProperty("seedColor");
  const [native] = nodes(tree, "Switch");
  expect(native?.props).toMatchObject({
    label: "Show sender and message preview",
    value: true,
    disabled: false,
  });
  (native?.props.onValueChange as (value: boolean) => void)(false);
  expect(changes).toEqual([false]);
  expect(
    nodes(
      draw(ToggleRow, {
        label: "a",
        value: false,
        disabled: true,
        onValueChange: noop,
      }),
      "Switch",
    )[0]?.props.disabled,
  ).toBe(true);
});

test("on Android the row is the one toggle control with the label merged in, and the switch inside is only drawn", () => {
  useThemeKind("android");
  const changes: boolean[] = [];
  const row = (value: boolean, extra: r<Record<string, unknown>> = {}) =>
    draw(ToggleRow, {
      label: "Show sender and message preview",
      value,
      onValueChange: (next: boolean) => changes.push(next),
      ...extra,
    });
  const tree = row(true);
  expect(nodes(tree, "Host")).toHaveLength(0);
  expect(nodes(tree, "Switch")).toHaveLength(0);
  const [line] = nodes(tree, "Row");
  // The row is a switch-role toggle at the 56 dp row height, so TalkBack reads the label with the
  // state and a tap on the label flips it.
  expect(modifierOf(line!, "toggleable")).toMatchObject({
    value: true,
    role: "switch",
  });
  expect(modifierOf(line!, "defaultMinSize")).toMatchObject({ minHeight: 56 });
  (modifierOf(line!, "toggleable").eventListener as () => void)();
  expect(changes).toEqual([false]);
  (
    modifierOf(nodes(row(false), "Row")[0]!, "toggleable")
      .eventListener as () => void
  )();
  expect(changes).toEqual([false, true]);
  // The switch takes no change handler and no colours: the patched host's monochrome palette draws it.
  const [native] = nodes(tree, "ComposeSwitch");
  expect(native?.props).toMatchObject({ value: true, enabled: true });
  expect(native?.props.onCheckedChange).toBeUndefined();
  expect(native?.props.colors).toBeUndefined();
  expect(text(nodes(tree, "ComposeText")[0])).toBe(
    "Show sender and message preview",
  );
  expect(nodes(tree, "ComposeText")[0]?.props.color).toBe("#171717");
  // A disabled row is not toggleable, and its switch is dimmed.
  const off = row(false, { disabled: true });
  expect(
    modifiersOf(nodes(off, "Row")[0]!).map((modifier) => modifier.$type),
  ).not.toContain("toggleable");
  expect(nodes(off, "ComposeSwitch")[0]?.props).toMatchObject({
    value: false,
    enabled: false,
  });
  expect(nodes(off, "ComposeText")[0]?.props.color).toBe(
    env.theme.tokens.disabledForeground,
  );
});

test("a toggle row's native host follows the system appearance, and Android seeds its palette from the neutral accent in both", () => {
  const iosHost = () =>
    nodes(
      draw(ToggleRow, { label: "a", value: false, onValueChange: noop }),
      "Host",
    )[0]?.props;
  const androidHost = () =>
    nodes(
      draw(ToggleRow, { label: "a", value: false, onValueChange: noop }),
      "ComposeHost",
    )[0]?.props;
  useThemeKind("ios-dark");
  expect(iosHost()).toMatchObject({ colorScheme: "dark" });
  useThemeKind("android-dark");
  expect(androidHost()).toMatchObject({
    colorScheme: "dark",
    seedColor: "#EDEDED",
  });
  useThemeKind("android");
  expect(androidHost()).toMatchObject({
    colorScheme: "light",
    seedColor: "#171717",
  });
});

const TABS = [
  { key: "all", label: "All", count: 9 },
  { key: "family", label: "Family", count: 120 },
  { key: "work", label: "Work", count: 0 },
];

test("tabs are a tab list: each tab says whether it is selected, with its unread count", () => {
  useThemeKind("ios");
  const chosen: string[] = [];
  const tree = draw(TabCarousel, {
    tabs: TABS,
    selected: "family",
    label: "Chat views",
    onSelect: (key: string) => chosen.push(key),
    trailing: { label: "New Space", onPress: noop },
  });
  expect(nodes(tree, "ScrollView")[0]?.props).toMatchObject({
    accessibilityRole: "tablist",
    accessibilityLabel: "Chat views",
    horizontal: true,
  });
  // A sideways drag on the row scrolls the row: it claims the gesture before a page-wide swipe can.
  expect(
    (
      nodes(tree, "ScrollView")[0]?.props
        .onMoveShouldSetResponder as () => boolean
    )(),
  ).toBe(true);
  const tabs = nodes(tree, "Pressable").filter(
    (node) => node.props.accessibilityRole === "tab",
  );
  expect(
    tabs.map((node) => [
      node.props.accessibilityLabel,
      (node.props.accessibilityState as { selected: boolean }).selected,
    ]),
  ).toEqual([
    ["All, 9 unread", false],
    ["Family, 99+ unread", true],
    ["Work", false],
  ]);
  (tabs[0]?.props.onPress as () => void)();
  expect(chosen).toEqual(["all"]);
  expect(touchHeight(tabs[0]!)).toBe(44);
  expect(pressable(tree, "New Space").props.accessibilityRole).toBe("button");
});

test("the add button after the tabs is Plus on iOS and the New Space icon on Android", async () => {
  const tabs = {
    tabs: TABS,
    selected: "all",
    label: "Chat views",
    onSelect: noop,
    trailing: { label: "New Space", onPress: noop },
  };
  useThemeKind("ios");
  expect(iconNames(draw(TabCarousel, tabs))).toEqual(["add"]);
  // Android draws the Material Symbol to an image for the native button, once.
  useThemeKind("android");
  env.system.os = "android";
  env.native.drawn.length = 0;
  try {
    const shown = mount(TabCarousel, tabs);
    shown.flush();
    await new Promise<void>((done) => setTimeout(done, 0));
    expect(env.native.drawn.map((drawn) => drawn.symbol)).toEqual([
      ICONS.newGroup.android,
    ]);
    shown.unmount();
  } finally {
    env.system.os = "ios";
  }
});

test("iOS tabs are capsules: the selected one is filled in the tonal tint with its label colour, the others plain, and counts follow the name", () => {
  useThemeKind("ios");
  const tree = draw(TabCarousel, {
    tabs: TABS,
    selected: "family",
    label: "Chat views",
    onSelect: noop,
  });
  // A capsule is 8 pt shorter than the 44 pt target that takes the tap.
  const capsules = nodes(tree, "View").filter(
    (node) => styleOf(node).height === 36,
  );
  expect(capsules).toHaveLength(3);
  expect(capsules.map((node) => styleOf(node).backgroundColor)).toEqual([
    undefined,
    env.theme.tokens.secondary,
    undefined,
  ]);
  expect(styleOf(capsules[0]!)).toMatchObject({
    borderRadius: 22,
    flexDirection: "row",
    paddingHorizontal: 16,
  });
  const labels = nodes(tree, "Text").filter((node) =>
    ["All", "Family", "Work"].includes(text(node)),
  );
  // The selected label is in the label colour, the others secondary; all are 15 pt semibold.
  expect(labels.map((node) => styleOf(node).color)).toEqual([
    env.theme.colors.labelSecondary,
    env.theme.colors.label,
    env.theme.colors.labelSecondary,
  ]);
  expect(styleOf(labels[0]!)).toMatchObject({
    fontSize: 15,
    fontWeight: "600",
  });
  // The counts are the compact badge, inside the capsule after the name.
  const counts = nodes(tree, "Text").filter((node) =>
    ["9", "99+"].includes(text(node)),
  );
  expect(counts.map(text)).toEqual(["9", "99+"]);
  expect(styleOf(counts[0]!).fontSize).toBe(11);
  expect(
    nodes(capsules[1]!, "View").filter(
      (node) => styleOf(node).backgroundColor === env.theme.colors.tint,
    ),
  ).toHaveLength(1);
});

test("a pressed iOS tab dims its whole touch target, and a pressed Android tab ripples", () => {
  useThemeKind("ios");
  const ios = nodes(
    draw(TabCarousel, {
      tabs: TABS,
      selected: "all",
      label: "Chat views",
      onSelect: noop,
    }),
    "Pressable",
  )[0]!;
  expect(pressedStyle(ios)).toMatchObject({ opacity: 0.6 });
  useThemeKind("android");
  const android = nodes(
    draw(TabCarousel, {
      tabs: TABS,
      selected: "all",
      label: "Chat views",
      onSelect: noop,
    }),
    "Pressable",
  )[0]!;
  expect(android.props.android_ripple).toMatchObject({
    color: env.theme.tokens.pressed,
  });
});

test("Android tabs are small Material tabs with a 3 pt indicator under the selected one only", () => {
  useThemeKind("android");
  const tree = draw(TabCarousel, {
    tabs: TABS,
    selected: "work",
    label: "Chat views",
    onSelect: noop,
  });
  const indicators = nodes(tree, "View").filter(
    (node) => styleOf(node).height === 3,
  );
  expect(indicators).toHaveLength(1);
  expect(styleOf(indicators[0]!)).toMatchObject({
    backgroundColor: "#171717",
    bottom: 0,
  });
  const [first] = nodes(tree, "Text");
  expect(styleOf(first!)).toMatchObject({ fontSize: 16, lineHeight: 24 });
  expect(touchHeight(nodes(tree, "Pressable")[0]!)).toBe(48);
});

test("a hidden sheet draws nothing", () => {
  useThemeKind("ios");
  expect(
    draw(BottomSheet, {
      visible: false,
      onClose: noop,
      label: "Reply suggestions",
      children: "x",
    }),
  ).toBeNull();
});

test("a sheet is at most 55% of the window high, scrolls its content inside, and fades it at the bottom", () => {
  useThemeKind("ios");
  env.window.height = 844;
  const tree = draw(BottomSheet, {
    visible: true,
    onClose: noop,
    label: "Reply suggestions",
    bottomOffset: 86,
    children: "Suggestions",
  });
  const [placement] = nodes(tree, "View");
  expect(styleOf(placement!)).toMatchObject({
    position: "absolute",
    left: 8,
    right: 8,
    bottom: 86,
    maxHeight: 464,
  });
  const [scroll] = nodes(tree, "ScrollView");
  expect(scroll?.props.showsVerticalScrollIndicator).toBe(true);
  expect(text(scroll)).toBe("Suggestions");
  const fade = nodes(tree, "View").find((node) =>
    String(styleOf(node).experimental_backgroundImage).includes(
      "linear-gradient",
    ),
  );
  expect(styleOf(fade!)).toMatchObject({
    position: "absolute",
    bottom: 0,
    height: 52,
  });
  expect(String(styleOf(fade!).experimental_backgroundImage)).toContain("rgb");
  expect(nodes(tree, "GlassView")).toHaveLength(1);
  expect(styleOf(nodes(tree, "GlassView")[0]!).borderTopLeftRadius).toBe(30);
  env.window.height = 800;
});

test("a sheet takes another share of the window when asked", () => {
  useThemeKind("ios");
  env.window.height = 1000;
  const [placement] = nodes(
    draw(BottomSheet, {
      visible: true,
      onClose: noop,
      label: "x",
      maxHeightRatio: 0.3,
      children: "x",
    }),
    "View",
  );
  expect(styleOf(placement!).maxHeight).toBe(300);
  env.window.height = 800;
});

test("the sheet's handle and VoiceOver's escape gesture close it", () => {
  useThemeKind("ios");
  const closed: string[] = [];
  const tree = draw(BottomSheet, {
    visible: true,
    onClose: () => closed.push("closed"),
    label: "Reply suggestions",
    children: "x",
  });
  const handle = pressable(tree, "Close Reply suggestions");
  expect(handle.props.accessibilityRole).toBe("button");
  (handle.props.onPress as () => void)();
  (nodes(tree, "View")[0]?.props.onAccessibilityEscape as () => void)();
  expect(closed).toEqual(["closed", "closed"]);
});

test("on Android the sheet is a full-width Material surface rounded at the top only", () => {
  useThemeKind("android");
  const tree = draw(BottomSheet, {
    visible: true,
    onClose: noop,
    label: "x",
    children: "x",
  });
  expect(styleOf(nodes(tree, "View")[0]!)).toMatchObject({
    left: 0,
    right: 0,
    bottom: 0,
  });
  const surface = nodes(tree, "View").find(
    (node) => styleOf(node).backgroundColor === "#F4F4F4",
  );
  expect(styleOf(surface!)).toMatchObject({
    borderTopLeftRadius: 28,
    borderBottomLeftRadius: 0,
  });
});
