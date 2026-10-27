import { expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  decorations,
  draw,
  env,
  everyNode,
  iconNames,
  load,
  modifierOf,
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
import { words } from "./ui-kit.support";
import { segmentedControl } from "./ui-native.support";

// The primitives the new Space flow adds or extends (UI-07): the selection
// mark, progress, segmented control, the
// letter index and the bottom action's text secondary.

const SegmentedControl = await load(
  "controls/native/SegmentsNative.tsx",
  "SegmentedControl",
);
const LetterIndex = await load("lists/native/LetterStrip.tsx", "LetterIndex");
const SpaceIconPicker = await load(
  "identity/SpaceIconPicker.tsx",
  "SpaceIconPicker",
);

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const call = (node: r<Node>, prop = "onPress", ...args: readonly unknown[]) =>
  (node.props[prop] as (...args: readonly unknown[]) => void)(...args);

const OPTIONS = [
  { key: "monthly", label: "Monthly" },
  { key: "yearly", label: "Yearly · Save [X]%" },
];

test("a segmented control is the system segmented picker on iOS where the build has no module for the titles' size, each option tagged with its key", () => {
  segmentedControl.available = false;
  for (const kind of ["ios", "ios-dark"] as const) {
    useThemeKind(kind);
    const chosen: string[] = [];
    const tree = draw(SegmentedControl, {
      label: "Billing period",
      options: OPTIONS,
      selected: "monthly",
      onSelect: (key: string) => chosen.push(key),
      layout: { marginTop: 8 },
    });
    expect(nodes(tree, "SwiftHost")[0]?.props).toMatchObject({
      matchContents: { vertical: true },
      style: [{ marginTop: 8 }, undefined],
    });
    const [picker] = nodes(tree, "Picker");
    // The label names the group for a screen reader; the segmented style does not draw it.
    expect(picker?.props).toMatchObject({
      label: "Billing period",
      selection: "monthly",
    });
    expect(modifierOf(picker!, "pickerStyle").style).toBe("segmented");
    const options = nodes(picker?.props.children, "SwiftText");
    expect(options.map((option) => text(option))).toEqual([
      "Monthly",
      "Yearly · Save [X]%",
    ]);
    expect(options.map((option) => modifierOf(option, "tag").tag)).toEqual([
      "monthly",
      "yearly",
    ]);
    (picker?.props.onSelectionChange as (key: string) => void)("yearly");
    expect(chosen).toEqual(["yearly"]);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(decorations(tree)).toEqual([]);
  }
});

test("iOS draws the system segmented control from the app's module, its titles in the caption role (the system's 13 pt) at the text size now on the device and its height with them (AD0-75, AD2-3)", () => {
  segmentedControl.available = true;
  for (const kind of ["ios", "ios-dark"] as const) {
    useThemeKind(kind);
    for (const fontScale of [1, 1.235, 3.571]) {
      env.window = { ...env.window, fontScale };
      const chosen: string[] = [];
      const tree = draw(SegmentedControl, {
        label: "Billing period",
        options: OPTIONS,
        selected: "monthly",
        onSelect: (key: string) => chosen.push(key),
        layout: { marginTop: 8 },
      });
      const [control] = nodes(tree, "SegmentedControlView");
      const label = env.theme.textStyle.caption.rn;
      // The titles grow as the role's text does, up to the role's own cap, and the control grows around them.
      const grown = Math.min(fontScale, label.maxFontSizeMultiplier);
      expect(control?.props).toMatchObject({
        segments: [
          { key: "monthly", title: "Monthly" },
          { key: "yearly", title: "Yearly · Save [X]%" },
        ],
        selected: "monthly",
        fontSize: label.fontSize * grown,
        fontWeight: "semibold",
        scheme: kind === "ios" ? "light" : "dark",
        accessibilityLabel: "Billing period",
        style: [
          { marginTop: 8 },
          { height: env.theme.size.control.segmented * grown },
        ],
      });
      call(control!, "onSegmentChosen", { nativeEvent: { key: "yearly" } });
      expect(chosen).toEqual(["yearly"]);
      // No SwiftUI host and no picker: the native view is the whole control.
      expect(nodes(tree, "Picker")).toHaveLength(0);
      expect(nodes(tree, "SwiftHost")).toHaveLength(0);
    }
  }
  env.window = { ...env.window, fontScale: 1 };
});

test("a dev client whose view draws every title in one weight keeps the titles it had: the tabLabel role in semibold (AD2-3)", () => {
  segmentedControl.available = true;
  segmentedControl.systemWeights = false;
  useThemeKind("ios");
  const tree = draw(SegmentedControl, {
    label: "Billing period",
    options: OPTIONS,
    selected: "monthly",
    onSelect: () => undefined,
  });
  const [control] = nodes(tree, "SegmentedControlView");
  expect(control?.props).toMatchObject({
    fontSize: env.theme.textStyle.tabLabel.rn.fontSize,
    fontWeight: "semibold",
  });
  segmentedControl.systemWeights = true;
});

test("on Android a segmented control is M3 Expressive's connected button group: the segments sharing the width, the chosen one in the accent, no outline, the outer ends full in every state (AD0-57, AD1-4)", () => {
  for (const kind of ["android", "android-dark"] as const) {
    useThemeKind(kind);
    const chosen: string[] = [];
    const tree = draw(SegmentedControl, {
      label: "Billing period",
      options: OPTIONS,
      selected: "yearly",
      onSelect: (key: string) => chosen.push(key),
    });
    // The host is at least the 48 dp touch area and grows with the text.
    expect(nodes(tree, "ComposeHost")[0]?.props.style).toEqual([
      undefined,
      undefined,
      { minHeight: 48 },
    ]);
    expect(nodes(tree, "SegmentedButton")).toHaveLength(0);
    expect(nodes(tree, "ToggleButton")).toHaveLength(0);
    const [group] = nodes(tree, "ConnectedButtonGroupView");
    // The group is named for a screen reader, and each segment's words are its own.
    expect(group?.props).toMatchObject({
      description: "Billing period",
      selected: "yearly",
      segments: OPTIONS.map((option: r<{ key: string; label: string }>) => ({
        key: option.key,
        label: option.label,
      })),
      containerColor: env.theme.color.surface.screen.inset,
      contentColor: env.theme.color.text.primary,
      selectedContainerColor: env.theme.color.accent.fill,
      selectedContentColor: env.theme.color.text.onAccent,
    });
    (
      group?.props.onSegmentChosen as (
        event: r<{ nativeEvent: { key: string } }>,
      ) => void
    )({ nativeEvent: { key: "monthly" } });
    expect(chosen).toEqual(["monthly"]);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(decorations(tree)).toEqual([]);
  }
});

test("the letter index is one adjustable strip: a touch jumps to the letter under it, a drag jumps at each letter, and a screen reader steps through the letters", () => {
  useThemeKind("ios-glass");
  const jumped: string[] = [];
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", "#"];
  const props = {
    letters,
    onSelect: (letter: string) => jumped.push(letter),
  };
  const mounted = mount(LetterIndex, props);
  const strip = () => nodes(mounted.tree, "View")[0]!;
  expect(strip().props).toMatchObject({
    accessible: true,
    accessibilityRole: "adjustable",
    accessibilityLabel: "Jump to letter",
  });
  // In the list's 16 pt margin, beside the rows (AD0-41); a letter 15 tall; touchable 28 further out, 44 in all.
  expect(styleOf(strip()).width).toBe(16);
  expect(strip().props.hitSlop).toEqual({ left: 28 });
  const marks = nodes(mounted.tree, "Text");
  expect(marks.map((node) => text(node))).toEqual(letters);
  expect(styleOf(marks[0]!)).toMatchObject({
    fontSize: 11,
    color: env.theme.color.accent.fill,
  });
  // The letters take no touch of their own and are hidden from a screen reader: the strip is the one control.
  expect(nodes(mounted.tree, "Pressable")).toHaveLength(0);
  const at = (y: number) => ({ nativeEvent: { locationY: y } });
  const handler = (name: string) =>
    strip().props[name] as (event?: unknown) => unknown;
  expect(handler("onStartShouldSetPanResponder")()).toBe(true);
  expect(handler("onPanResponderTerminationRequest")()).toBe(false);
  // A touch on the first letter jumps to it, and the strip is washed while the finger is down.
  handler("onPanResponderGrant")(at(2));
  expect(jumped).toEqual(["A"]);
  mounted.update(props);
  expect(styleOf(strip()).backgroundColor).toBe(
    env.theme.color.surface.screen.inset,
  );
  // A drag jumps at each new letter, never twice at one, and keeps to the two ends.
  handler("onPanResponderMove")(at(9));
  handler("onPanResponderMove")(at(31));
  handler("onPanResponderMove")(at(32));
  handler("onPanResponderMove")(at(5000));
  handler("onPanResponderMove")(at(-40));
  expect(jumped).toEqual(["A", "C", "#", "A"]);
  handler("onPanResponderRelease")();
  mounted.update(props);
  expect(styleOf(strip()).backgroundColor).toBe("transparent");
  // A screen reader hears the strip as adjustable, with the letter it is on, and swipes one letter at a time.
  const adjust = (actionName: string) =>
    handler("onAccessibilityAction")({ nativeEvent: { actionName } });
  jumped.length = 0;
  adjust("increment");
  adjust("increment");
  adjust("decrement");
  expect(jumped).toEqual(["A", "B", "A"]);
  mounted.update(props);
  expect(strip().props.accessibilityValue).toEqual({ text: "A" });
});

const GLYPHS = [
  { key: "home", icon: "home", label: "Home" },
  { key: "heart", icon: "heart", label: "Heart" },
];
const COLORS = [
  { key: "blue", tone: 0, label: "Blue" },
  { key: "teal", tone: 5, label: "Teal" },
];
const picker = (extra: r<Record<string, unknown>> = {}) => {
  const chosen: unknown[] = [];
  const tree = draw(SpaceIconPicker, {
    name: "Family",
    glyphs: GLYPHS,
    colors: COLORS,
    value: null,
    onChange: (value: unknown) => chosen.push(value),
    ...extra,
  });
  return { chosen, tree };
};

/** Every element a screen reader can press or choose, by its label. */
const labels = (tree: unknown) =>
  everyNode(tree)
    .map((node: r<Node>) => node.props.accessibilityLabel)
    .filter((label: unknown) => typeof label === "string");

test("the Space icon picker is the camera with the (+) at its corner until an icon is chosen (R3-47: no Add icon words), then its colours, glyphs and Remove icon", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const empty = picker();
    expect(symbols(empty.tree, "camera")).toHaveLength(1);
    expect(symbols(empty.tree, "add")).toHaveLength(1);
    expect(words(empty.tree)).not.toContain("Add icon");
    expect(labels(empty.tree)).not.toContain("Blue colour");
    // Choosing starts from the first glyph and colour.
    call(pressable(empty.tree, "Choose Space icon"));
    expect(empty.chosen).toEqual([{ glyph: "home", color: "blue" }]);

    const { chosen, tree } = picker({
      value: { glyph: "heart", color: "teal" },
    });
    expect(symbols(tree, "camera")).toHaveLength(0);
    expect(labels(tree)).toContain("Family icon");
    const checked = (label: string) =>
      pressable(tree, label).props.accessibilityState;
    expect(checked("Teal colour")).toMatchObject({ checked: true });
    expect(checked("Blue colour")).toMatchObject({ checked: false });
    expect(checked("Heart icon")).toMatchObject({ checked: true });
    call(pressable(tree, "Blue colour"));
    call(pressable(tree, "Home icon"));
    expect(chosen).toEqual([
      { glyph: "heart", color: "blue" },
      { glyph: "home", color: "teal" },
    ]);
    expect(words(tree)).toContain("Remove icon");
    // Each colour and glyph is a full touch target.
    for (const label of ["Blue colour", "Home icon"])
      expect(
        Math.max(
          ...everyNode(pressable(tree, label)).map((node: r<Node>) =>
            touchHeight(node),
          ),
        ),
      ).toBeGreaterThanOrEqual(env.theme.size.hit);
    expect(decorations(tree)).toEqual([]);
  }
});

test("the picker's swatches are the Space icon palette, not the avatar's grey, and an icon it does not offer reads as none", () => {
  useThemeKind("ios");
  const { tree } = picker({ value: { glyph: "heart", color: "teal" } });
  const fills = everyNode(tree).map(
    (node: r<Node>) => styleOf(node).backgroundColor,
  );
  expect(fills).toContain(env.theme.spaceIconTints[5]?.background);
  expect(fills).toContain(env.theme.spaceIconTints[0]?.background);
  expect(
    labels(picker({ value: { glyph: "rocket", color: "teal" } }).tree),
  ).toContain("Choose Space icon");
});
