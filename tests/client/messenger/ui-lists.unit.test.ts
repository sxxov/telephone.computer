import { expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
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
  type Node,
  type ThemeKind,
} from "./ui.support";

const PlainRow = await load("components/PlainRow.tsx", "PlainRow");
const RowDivider = await load("components/PlainRow.tsx", "RowDivider");
const RowGap = await load("components/PlainRow.tsx", "RowGap");
const SectionHeader = await load(
  "components/SectionHeader.tsx",
  "SectionHeader",
);
const ToggleRow = await load("components/ToggleRow.tsx", "ToggleRow");
const TabCarousel = await load("components/TabCarousel.tsx", "TabCarousel");

const noop = () => undefined;

test("a plain row is a button named by its title and subtitle, with a 44 pt minimum and a chevron when it opens a page", () => {
  useThemeKind("ios");
  const pressed: string[] = [];
  const tree = draw(PlainRow, {
    title: "WhatsApp",
    subtitle: "+60 12-345 6789",
    chevron: true,
    onPress: () => pressed.push("open"),
  });
  const [button] = nodes(tree, "Pressable");
  expect(button?.props).toMatchObject({
    accessibilityRole: "button",
    accessibilityLabel: "WhatsApp, +60 12-345 6789",
    accessibilityState: { disabled: false },
  });
  expect(touchHeight(button!)).toBeGreaterThanOrEqual(44);
  expect(symbols(tree, "forward")).toHaveLength(1);
  (button?.props.onPress as () => void)();
  expect(pressed).toEqual(["open"]);
  expect(
    symbols(draw(PlainRow, { title: "a", onPress: noop }), "forward"),
  ).toHaveLength(0);
});

test("a plain row can name itself for screen readers, be an action in the accent colour, or be disabled", () => {
  useThemeKind("ios");
  const tree = draw(PlainRow, {
    title: "View all messages…",
    tinted: true,
    accessibilityLabel: "View all messages",
    accessibilityHint: "Shows every match",
    onPress: noop,
  });
  expect(nodes(tree, "Pressable")[0]?.props).toMatchObject({
    accessibilityLabel: "View all messages",
    accessibilityHint: "Shows every match",
  });
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe(env.theme.tokens.primary);
  const off = draw(PlainRow, { title: "Mute", disabled: true, onPress: noop });
  expect(nodes(off, "Pressable")[0]?.props).toMatchObject({
    disabled: true,
    accessibilityState: { disabled: true },
  });
  expect(styleOf(nodes(off, "Text")[0]!).color).toBe(
    env.theme.tokens.disabledForeground,
  );
});

test("a plain row is as tall as what it holds: a title is a 44 pt row, a subtitle makes it taller, a person or chat is as tall as a chat row", () => {
  useThemeKind("ios");
  const height = (props: r<Record<string, unknown>>) =>
    styleOf(
      nodes(
        draw(PlainRow, { title: "a", onPress: noop, ...props }),
        "Pressable",
      )[0]!,
    ).minHeight;
  expect([
    height({}),
    height({ subtitle: "b" }),
    height({ prominent: true }),
  ]).toEqual([
    env.theme.size.row,
    env.theme.size.rowTall,
    env.theme.size.rowProminent,
  ]);
});

test("a pressed row shows a highlight behind it on iOS instead of dimming, and ripples on Android", () => {
  useThemeKind("ios");
  const ios = nodes(
    draw(PlainRow, { title: "WhatsApp", onPress: noop }),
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
      draw(PlainRow, { title: "WhatsApp", onPress: noop }),
      "Pressable",
    )[0]!;
    // M3 Expressive list item spacing (ui.md 1.10): 12 dp after the leading element, 10 dp above and below.
    expect(pressedStyle(android)).toEqual({
      minHeight: 56,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 10,
    });
    expect(android.props.android_ripple).toEqual({
      color: env.theme.tokens.pressed,
    });
  }
});

test("on iOS a row's divider is a hairline under it, inset to the text; Android draws none and sets rows apart by space", () => {
  useThemeKind("ios");
  const line = (inset: string) =>
    nodes(draw(RowDivider, { inset }), "View").map(styleOf);
  expect(line("icon")).toEqual([
    {
      position: "absolute",
      right: 0,
      bottom: 0,
      left: 60,
      height: 1,
      backgroundColor: env.theme.tokens.border,
    },
  ]);
  expect(
    ["none", "icon", "app", "avatar"].map((inset) => line(inset)[0]?.left),
  ).toEqual([16, 60, 74, 80]);
  const row = draw(PlainRow, { title: "a", divider: "app", onPress: noop });
  expect(
    nodes(row, "View").filter((node) => styleOf(node).height === 1),
  ).toHaveLength(1);
  expect(
    nodes(draw(PlainRow, { title: "a", onPress: noop }), "View").filter(
      (node) => styleOf(node).height === 1,
    ),
  ).toHaveLength(0);
  expect(decorations(row)).toEqual([]);
  useThemeKind("android");
  expect(nodes(draw(RowDivider, { inset: "app" }), "View")).toHaveLength(0);
  expect(
    nodes(
      draw(PlainRow, { title: "a", divider: "app", onPress: noop }),
      "View",
    ).filter((node) => styleOf(node).height === 1),
  ).toHaveLength(0);
  expect(styleOf(nodes(draw(RowGap, {}), "View")[0]!)).toEqual({ height: 4 });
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
    // As tall as its tabs: a scroll view's default growth would share the column's spare height with the list.
    style: { flexGrow: 0 },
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
    env.theme.tokens.mutedForeground,
    env.theme.tokens.foreground,
    env.theme.tokens.mutedForeground,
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
      (node) => styleOf(node).backgroundColor === env.theme.tokens.primary,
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
  // M3 tab labels are titleSmall, 14 / 20.
  expect(styleOf(first!)).toMatchObject({ fontSize: 14, lineHeight: 20 });
  expect(touchHeight(nodes(tree, "Pressable")[0]!)).toBe(48);
});

test("an Android tab lays its unread count out beside the label, raised to its top, so a short label never clips a two-digit count; the indicator spans the label", () => {
  useThemeKind("android");
  const tree = draw(TabCarousel, {
    tabs: [
      { key: "all", label: "All", count: 15 },
      { key: "falcon", label: "Falcon team", count: 15 },
    ],
    selected: "all",
    label: "Chat views",
    onSelect: noop,
  });
  const [all] = nodes(tree, "Pressable");
  expect(styleOf(all!)).toMatchObject({
    height: 48,
    flexDirection: "row",
    paddingHorizontal: 16,
  });
  // The label's column, then the count's: nothing floats over the label's corner.
  const [label, count] = (all!.props.children as unknown[]).filter(
    (child) => child !== false && child !== null && child !== undefined,
  ) as Node[];
  expect(text(label)).toBe("All");
  expect(text(count)).toBe("15");
  expect(styleOf(count!)).toMatchObject({ paddingTop: 8, paddingLeft: 2 });
  expect(styleOf(count!).position).toBeUndefined();
  const badge = nodes(count, "View").find(
    (node) => styleOf(node).height === 16,
  );
  expect(styleOf(badge!).position).toBeUndefined();
  // The selected tab's indicator sits in the label's column, so it is the label's width.
  const indicator = nodes(label, "View").find(
    (node) => styleOf(node).height === 3,
  );
  expect(styleOf(indicator!)).toMatchObject({
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  });
});
