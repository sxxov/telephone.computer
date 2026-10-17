import { expect, test } from "bun:test";
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";
import {
  decorations,
  draw,
  env,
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

// The primitives the new Space flow adds or extends (UI-07): the selection
// mark, progress, the labelled field row, the header's glass text action,
// segmented control, cards, the letter index and the bottom action's text
// secondary.

const SelectMark = await load("components/SelectMark.tsx", "SelectMark");
const StepProgress = await load("components/StepProgress.tsx", "StepProgress");
const FieldRow = await load("components/FieldRow.tsx", "FieldRow");
const SegmentedControl = await load(
  "components/SegmentedControl.tsx",
  "SegmentedControl",
);
const GlassCard = await load("components/GlassCard.tsx", "GlassCard");
const SelectableCard = await load("components/GlassCard.tsx", "SelectableCard");
const PlanCard = await load("components/PlanCard.tsx", "PlanCard");
const RemovableAvatar = await load(
  "components/RemovableAvatar.tsx",
  "RemovableAvatar",
);
const LetterIndex = await load("components/LetterIndex.tsx", "LetterIndex");
const IconPicker = await load("components/IconPicker.tsx", "IconPicker");
const SpaceIcon = await load("components/SpaceIcon.tsx", "SpaceIcon");
const ListRow = await load("components/ListRow.tsx", "ListRow");
const BottomAction = await load("components/BottomAction.tsx", "BottomAction");
const useActionInset = (await load(
  "components/BottomAction.tsx",
  "useActionInset",
)) as unknown as (secondary?: "glass" | "text" | null) => number;
const ScreenHeader = await load("shell/ScreenHeader.tsx", "ScreenHeader");

const noop = () => undefined;
const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const call = (node: r<Node>, prop = "onPress", ...args: readonly unknown[]) =>
  (node.props[prop] as (...args: readonly unknown[]) => void)(...args);

test("a select mark is the system checkmark in the tint on iOS, nothing when off, and no host", () => {
  useThemeKind("ios-glass");
  const on = draw(SelectMark, { checked: true });
  expect(styleOf(nodes(on, "View")[0]!)).toMatchObject({
    width: 24,
    height: 24,
  });
  // The SF Symbol of the table, semibold, drawn by the system: no native host per row.
  const [check] = symbols(on, "check");
  expect(check?.props).toMatchObject({
    size: 20,
    weight: "semibold",
    tintColor: env.theme.tokens.primary,
  });
  expect(nodes(on, "SwiftHost")).toHaveLength(0);
  const off = draw(SelectMark, { checked: false });
  expect(symbols(off, "check")).toHaveLength(0);
  // The box keeps its room when off, so a row does not move as it is selected.
  expect(styleOf(nodes(off, "View")[0]!)).toMatchObject({
    width: 24,
    height: 24,
  });
  for (const tree of [on, off]) {
    expect(decorations(tree)).toEqual([]);
    // Decoration: the row says whether it is selected.
    expect(nodes(tree, "View")[0]?.props.accessibilityElementsHidden).toBe(
      true,
    );
  }
});

test("on Android a row's select mark is the Material checkbox symbol in the tokens, with no host", () => {
  for (const [kind, tint, quiet] of [
    ["android", "#171717", "#4A4A4A"],
    ["android-dark", "#EDEDED", "#A3A3A3"],
  ] as const) {
    useThemeKind(kind);
    for (const checked of [true, false]) {
      const tree = draw(SelectMark, { checked });
      const name = checked ? "checkboxOn" : "checkboxOff";
      const [symbol] = symbols(tree, name);
      expect(symbol?.props).toMatchObject({
        tintColor: checked ? tint : quiet,
        size: 24,
      });
      expect(iconNames(tree)).toEqual([name]);
      // Symbols, not native views: a long list of rows holds no ComposeView.
      expect(nodes(tree, "ComposeHost")).toHaveLength(0);
      expect(nodes(tree, "Checkbox")).toHaveLength(0);
      // Decoration: the row says whether it is selected.
      expect(nodes(tree, "View")[0]?.props.accessibilityElementsHidden).toBe(
        true,
      );
    }
  }
  expect(ICONS.checkboxOn).toEqual({
    ios: "checkmark.square.fill",
    android: "check_box",
  });
  expect(ICONS.checkboxOff).toEqual({
    ios: "square",
    android: "check_box_outline_blank",
  });
});

test("a standalone select mark on Android is Material's checkbox in the tokens, which takes no touch of its own", () => {
  for (const [kind, tint, onTint, quiet] of [
    ["android", "#171717", "#FFFFFF", "#4A4A4A"],
    ["android-dark", "#EDEDED", "#0A0A0A", "#A3A3A3"],
  ] as const) {
    useThemeKind(kind);
    for (const checked of [true, false]) {
      const tree = draw(SelectMark, { checked, standalone: true });
      const [box] = nodes(tree, "Checkbox");
      expect(box?.props).toMatchObject({
        value: checked,
        colors: {
          checkedColor: tint,
          checkmarkColor: onTint,
          uncheckedColor: quiet,
        },
      });
      // No handler: the row is what is pressed.
      expect(box?.props.onCheckedChange).toBeUndefined();
      expect(nodes(tree, "ComposeHost")[0]?.props.matchContents).toBe(true);
      expect(nodes(tree, "View")[0]?.props.accessibilityElementsHidden).toBe(
        true,
      );
      expect(iconNames(tree)).toEqual([]);
    }
  }
  // On iOS the mark is the same system checkmark either way.
  useThemeKind("ios");
  expect(
    symbols(draw(SelectMark, { checked: true, standalone: true }), "check"),
  ).toHaveLength(1);
});

test("a selectable list row is a checkbox that says whether it is checked, and its press toggles it", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const pressed: string[] = [];
    const tree = draw(ListRow, {
      title: "Tan family",
      subtitle: "WhatsApp",
      selected: true,
      onPress: () => pressed.push("toggle"),
    });
    const row = pressable(tree, "Tan family, WhatsApp");
    expect(row.props).toMatchObject({
      accessibilityRole: "checkbox",
      accessibilityState: { disabled: false, checked: true },
    });
    expect(iconNames(tree).filter((name) => name.startsWith("check"))).toEqual([
      kind.startsWith("ios") ? "check" : "checkboxOn",
    ]);
    expect(nodes(tree, "ComposeHost")).toHaveLength(0);
    call(row);
    expect(pressed).toEqual(["toggle"]);
    const off = draw(ListRow, {
      title: "Hafiz",
      selected: false,
      onPress: noop,
    });
    expect(pressable(off, "Hafiz").props.accessibilityState).toEqual({
      disabled: false,
      checked: false,
    });
    // A row without `selected` stays a plain button.
    const plain = draw(ListRow, { title: "Settings", onPress: noop });
    expect(pressable(plain, "Settings").props.accessibilityRole).toBe("button");
    expect(symbols(plain, "check")).toHaveLength(0);
  }
});

test("step progress is one native bar filled to the step's share, and speaks as one element", () => {
  useThemeKind("ios-glass");
  const tree = draw(StepProgress, { step: 2, total: 4 });
  const [root] = nodes(tree, "View");
  expect(root?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "progressbar",
    accessibilityLabel: "Step 2 of 4",
    accessibilityValue: { min: 1, max: 4, now: 2 },
  });
  // One bar, the shared native progress view, hidden from a screen reader.
  expect(nodes(tree, "ProgressView")).toHaveLength(1);
  expect(nodes(tree, "ProgressView")[0]?.props.value).toBe(0.5);
  expect(nodes(tree, "View")[1]?.props.accessibilityElementsHidden).toBe(true);
  expect(text(tree)).toBe("Step 2 of 4");
  expect(decorations(tree)).toEqual([]);
  const last = draw(StepProgress, { step: 4, total: 4 });
  expect(nodes(last, "ProgressView")[0]?.props.value).toBe(1);
  useThemeKind("android");
  const android = draw(StepProgress, { step: 1, total: 4 });
  expect(nodes(android, "LinearProgress")[0]?.props.progress).toBe(0.25);
});

test("a stacked field row keeps its label visible above it, with an address keyboard, a send key and a glyph", () => {
  useThemeKind("ios-glass");
  const typed: string[] = [];
  const submitted: string[] = [];
  const tree = draw(FieldRow, {
    stacked: true,
    label: "Invite by email",
    value: "mei@",
    placeholder: "name@example.com",
    kind: "email",
    icon: "mail",
    submitKey: "send",
    onChangeText: (value: string) => typed.push(value),
    onSubmit: () => submitted.push("send"),
  });
  expect(text(tree)).toContain("Invite by email");
  const [input] = nodes(tree, "TextInput");
  expect(input?.props).toMatchObject({
    accessibilityLabel: "Invite by email",
    placeholder: "name@example.com",
    keyboardType: "email-address",
    autoCapitalize: "none",
    autoComplete: "email",
    returnKeyType: "send",
    editable: true,
  });
  call(input!, "onChangeText", "mei@example.com");
  call(input!, "onSubmitEditing");
  expect(typed).toEqual(["mei@example.com"]);
  expect(submitted).toEqual(["send"]);
  expect(symbols(tree, "mail")).toHaveLength(1);
  // Without a send key the return key says done; without a submit it is the default.
  const done = draw(FieldRow, {
    label: "Name",
    value: "",
    onChangeText: noop,
    onSubmit: noop,
  });
  expect(nodes(done, "TextInput")[0]?.props.returnKeyType).toBe("done");
  expect(decorations(tree)).toEqual([]);
});

test("a title field capitalises words and offers no autofill of the person's own name", () => {
  useThemeKind("ios-glass");
  const title = draw(FieldRow, {
    stacked: true,
    label: "Space name",
    value: "Family",
    kind: "title",
    maxLength: 120,
    onChangeText: noop,
  });
  const [input] = nodes(title, "TextInput");
  expect(input?.props).toMatchObject({
    autoCapitalize: "words",
    maxLength: 120,
  });
  expect(input?.props.autoComplete).toBeUndefined();
  expect(input?.props.textContentType).toBeUndefined();
  const fixed = draw(FieldRow, {
    stacked: true,
    label: "Space name",
    value: "Family",
    disabled: true,
    onChangeText: noop,
  });
  expect(nodes(fixed, "TextInput")[0]?.props.editable).toBe(false);
  expect(symbols(title, "mail")).toHaveLength(0);
});

test("the header takes a word as an action: plain text, or in a glass capsule on iOS", () => {
  useThemeKind("ios-glass");
  const pressed: string[] = [];
  const plain = draw(ScreenHeader, {
    leading: { label: "Back", icon: "back", onPress: noop },
    trailing: [
      { label: "Skip", text: "Skip", onPress: () => pressed.push("plain") },
    ],
  });
  // The back button is the system glass circle, and the word a borderless text button.
  expect(
    nodes(plain, "SwiftButton").map(
      (button) => modifierOf(button, "buttonStyle").style,
    ),
  ).toEqual(["glass", "borderless"]);
  expect(text(plain)).toContain("Skip");
  const glassViews = (tree: unknown) => nodes(tree, "GlassView").length;
  const capsule = draw(ScreenHeader, {
    leading: { label: "Back", icon: "back", onPress: noop },
    trailing: [
      {
        label: "Skip",
        text: "Skip",
        glass: true,
        onPress: () => pressed.push("glass"),
      },
    ],
  });
  // The back button's glass is the system's own, and the capsule round the word is the one glass view.
  expect(glassViews(plain)).toBe(0);
  expect(glassViews(capsule)).toBe(1);
  // The word's frame is its 44 pt touch area.
  const word = pressable(capsule, "Skip").props.native as Node;
  expect(
    modifierOf(nodes(word.props.children, "SwiftText")[0]!, "frame"),
  ).toMatchObject({ minHeight: 44 });
  call(pressable(plain, "Skip"));
  call(pressable(capsule, "Skip"));
  expect(pressed).toEqual(["plain", "glass"]);
  useThemeKind("android");
  const flat = draw(ScreenHeader, {
    trailing: [{ label: "Skip", text: "Skip", glass: true, onPress: noop }],
  });
  expect(nodes(flat, "GlassView")).toHaveLength(0);
});

const OPTIONS = [
  { key: "monthly", label: "Monthly" },
  { key: "yearly", label: "Yearly · Save [X]%" },
];

test("a segmented control is the system segmented picker on iOS, each option tagged with its key", () => {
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

test("on Android a segmented control is Material's single-choice segmented button row, one selected", () => {
  for (const kind of ["android", "android-dark"] as const) {
    useThemeKind(kind);
    const chosen: string[] = [];
    const tree = draw(SegmentedControl, {
      label: "Billing period",
      options: OPTIONS,
      selected: "yearly",
      onSelect: (key: string) => chosen.push(key),
    });
    // The host is at least the 48 dp touch area and grows with the text, and the row is named for the group.
    expect(nodes(tree, "ComposeHost")[0]?.props.style).toEqual([
      undefined,
      undefined,
      { minHeight: 48 },
    ]);
    const [row] = nodes(tree, "SegmentedButtonRow");
    expect(modifierOf(row!, "semantics").contentDescription).toBe(
      "Billing period",
    );
    const buttons = nodes(tree, "SegmentedButton");
    expect(buttons.map((button) => button.props.selected)).toEqual([
      false,
      true,
    ]);
    expect(buttons.map((button) => text(button))).toEqual([
      "Monthly",
      "Yearly · Save [X]%",
    ]);
    expect(buttons[0]?.props.colors).toMatchObject({
      activeContainerColor: env.theme.tokens.secondary,
      inactiveContentColor: env.theme.tokens.foreground,
    });
    (buttons[0]?.props.onClick as () => void)();
    expect(chosen).toEqual(["monthly"]);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(decorations(tree)).toEqual([]);
  }
});

test("a card holds its content on the surface colour with no glass, and a chosen selectable card has a tint ring that is not a border", () => {
  useThemeKind("ios-glass");
  const card = draw(GlassCard, { children: "Note" });
  expect(nodes(card, "GlassView")).toHaveLength(0);
  expect(styleOf(nodes(card, "View")[0]!)).toMatchObject({
    backgroundColor: env.theme.colors.surface,
    borderRadius: env.theme.radius.card,
  });
  expect(text(card)).toBe("Note");
  const pressed: string[] = [];
  const chosen = draw(SelectableCard, {
    selected: true,
    onPress: () => pressed.push("pick"),
    children: "Space",
  });
  const [ring] = nodes(chosen, "View");
  expect(styleOf(ring!)).toMatchObject({
    padding: 3,
    borderRadius: 21,
    backgroundColor: env.theme.colors.tint,
  });
  expect(nodes(chosen, "GlassView")).toHaveLength(0);
  const radio = nodes(chosen, "Pressable")[0]!;
  expect(radio.props).toMatchObject({
    accessibilityRole: "radio",
    accessibilityState: { checked: true },
  });
  call(radio);
  expect(pressed).toEqual(["pick"]);
  const other = draw(SelectableCard, {
    selected: false,
    onPress: noop,
    children: "Space Plus",
  });
  expect(styleOf(nodes(other, "View")[0]!).backgroundColor).toBe("transparent");
  expect(decorations(chosen)).toEqual([]);
  useThemeKind("android");
  expect(
    nodes(draw(GlassCard, { children: "Note" }), "GlassView"),
  ).toHaveLength(0);
});

const PLAN = {
  name: "Space",
  price: "[PRICE]",
  period: "/ month",
  features: ["Up to [N] members", "30-day recovery if you cancel"],
};

test("a plan card lists its price, period and features with a check each, and takes a choice or none", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const alone = draw(PlanCard, PLAN);
    expect(text(alone)).toContain("Space");
    expect(text(alone)).toContain("[PRICE]");
    expect(text(alone)).toContain("/ month");
    expect(text(alone)).toContain("Up to [N] members");
    expect(symbols(alone, "check")).toHaveLength(2);
    expect(nodes(alone, "Pressable")).toHaveLength(0);
    expect(nodes(alone, "Checkbox")).toHaveLength(0);
    const picked: string[] = [];
    const several = draw(PlanCard, {
      ...PLAN,
      size: "compact",
      billing: "Billed once a year",
      badge: "Save [X]%",
      choice: { selected: true, onSelect: () => picked.push("plus") },
    });
    expect(text(several)).toContain("Save [X]%");
    expect(text(several)).toContain("Billed once a year");
    // One check per feature, and the mark: the system checkmark on iOS, a Material checkbox symbol on Android.
    const ios = kind.startsWith("ios");
    expect(symbols(several, "check")).toHaveLength(ios ? 3 : 2);
    expect(symbols(several, "checkboxOn")).toHaveLength(ios ? 0 : 1);
    expect(nodes(several, "ComposeHost")).toHaveLength(0);
    call(nodes(several, "Pressable")[0]!);
    expect(picked).toEqual(["plus"]);
    expect(decorations(several)).toEqual([]);
  }
});

test("a removable avatar names the chat to remove, shows a close badge and a short name", () => {
  useThemeKind("ios-glass");
  const removed: string[] = [];
  const tree = draw(RemovableAvatar, {
    name: "Tan family",
    seed: "key-1",
    network: "whatsapp",
    shortName: "Tan",
    onRemove: () => removed.push("tan"),
  });
  const button = pressable(tree, "Remove Tan family");
  expect(button.props.accessibilityRole).toBe("button");
  expect(symbols(tree, "close")).toHaveLength(1);
  expect(text(tree)).toContain("Tan");
  call(button);
  expect(removed).toEqual(["tan"]);
  expect(decorations(tree)).toEqual([]);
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
  // As dense as the system's: 28 wide, a letter 15 tall, touchable 16 further out.
  expect(styleOf(strip()).width).toBe(28);
  expect(strip().props.hitSlop).toEqual({ left: 16 });
  const marks = nodes(mounted.tree, "Text");
  expect(marks.map((node) => text(node))).toEqual(letters);
  expect(styleOf(marks[0]!)).toMatchObject({
    fontSize: 11,
    color: env.theme.colors.tint,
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
  expect(styleOf(strip()).backgroundColor).toBe(env.theme.colors.fill);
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
  const tree = draw(IconPicker, {
    name: "Family",
    glyphs: GLYPHS,
    colors: COLORS,
    value: null,
    onChange: (value: unknown) => chosen.push(value),
    ...extra,
  });
  return { chosen, tree };
};

test("the icon picker is a glass Camera button until an icon is added, then its colours and glyphs and a way to remove it", () => {
  useThemeKind("ios-glass");
  const empty = picker();
  const circle = pressable(empty.tree, "Choose Space icon");
  expect(styleOf(circle)).toMatchObject({ width: 112, height: 112 });
  expect(symbols(empty.tree, "camera")).toHaveLength(1);
  // Nothing to choose from until an icon is added; adding starts from the first glyph and colour.
  expect(
    nodes(empty.tree, "Pressable").map((node) => node.props.accessibilityLabel),
  ).toEqual(["Choose Space icon", "Add icon"]);
  call(circle);
  call(pressable(empty.tree, "Add icon"));
  expect(empty.chosen).toEqual([
    { glyph: "home", color: "blue" },
    { glyph: "home", color: "blue" },
  ]);

  const { chosen, tree } = picker({ value: { glyph: "heart", color: "teal" } });
  expect(symbols(tree, "camera")).toHaveLength(0);
  expect(
    nodes(tree, "View").some(
      (node) => node.props.accessibilityLabel === "Family icon",
    ),
  ).toBe(true);
  // The chosen glyph is drawn large and again in its tile.
  expect(symbols(tree, "heart")).toHaveLength(2);
  expect(symbols(tree, "home")).toHaveLength(1);
  const state = (label: string) =>
    pressable(tree, label).props.accessibilityState;
  expect(state("Teal colour")).toEqual({ checked: true });
  expect(state("Blue colour")).toEqual({ checked: false });
  expect(state("Heart icon")).toEqual({ checked: true });
  expect(state("Home icon")).toEqual({ checked: false });
  call(pressable(tree, "Blue colour"));
  call(pressable(tree, "Home icon"));
  call(pressable(tree, "Remove icon"));
  expect(chosen).toEqual([
    { glyph: "heart", color: "blue" },
    { glyph: "home", color: "teal" },
    null,
  ]);
  for (const label of ["Blue colour", "Home icon"])
    expect(touchHeight(pressable(tree, label))).toBeGreaterThanOrEqual(44);
  // Remove icon is a text button whose label frame is its 44 pt touch area.
  const remove = pressable(tree, "Remove icon").props.native as Node;
  expect(
    modifierOf(nodes(remove.props.children, "SwiftText")[0]!, "frame"),
  ).toMatchObject({ minHeight: 44 });
  expect(decorations(tree)).toEqual([]);
});

test("the picker's colour swatches are the Space icon palette, and its chosen marks are the neutral accent", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const { tree } = picker({ value: { glyph: "heart", color: "teal" } });
    const fills = (label: string) =>
      nodes(pressable(tree, label), "View").map(
        (node) => styleOf(node).backgroundColor,
      );
    // The swatch is the colour's own tint, which is a person's choice, not the avatar's grey.
    expect(fills("Teal colour")).toContainEqual(
      env.theme.spaceIconTints[5]?.background,
    );
    expect(fills("Blue colour")).toContainEqual(
      env.theme.spaceIconTints[0]?.background,
    );
    expect(fills("Blue colour")).not.toContainEqual(
      env.theme.avatar.background,
    );
    // The chosen colour's ring and the chosen glyph's tile are the accent (C135).
    expect(fills("Teal colour")).toContainEqual(env.theme.colors.tint);
    expect(fills("Heart icon")).toContainEqual(env.theme.colors.tint);
  }
});

test("an icon the picker does not offer reads as none, the circle takes a size, and every platform draws it", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    expect(
      nodes(
        picker({ value: { glyph: "rocket", color: "teal" } }).tree,
        "Pressable",
      ).map((node) => node.props.accessibilityLabel),
    ).toContain("Choose Space icon");
    const small = picker({
      size: 72,
      value: { glyph: "home", color: "blue" },
    });
    expect(
      nodes(small.tree, "View").some(
        (node) =>
          (node.props.style as { width?: number } | undefined)?.width === 72,
      ),
    ).toBe(true);
    expect(nodes(small.tree, "Pressable").length).toBeGreaterThan(4);
  }
});

test("a Space icon is a round glyph on its own colour, or the name's neutral monogram until it has one", () => {
  useThemeKind("ios-glass");
  const chosen = draw(SpaceIcon, {
    look: { icon: "trophy", tone: 2 },
    name: "Family",
    size: 64,
  });
  expect(symbols(chosen, "trophy")).toHaveLength(1);
  expect(styleOf(nodes(chosen, "View")[0]!)).toMatchObject({
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: env.theme.spaceIconTints[2]?.background,
  });
  expect(decorations(chosen)).toEqual([]);
  const bare = draw(SpaceIcon, { look: null, name: "Family", size: 64 });
  expect(text(bare)).toBe("F");
  expect(symbols(bare, "trophy")).toHaveLength(0);
  // A colour this app does not know is drawn on the avatar's neutral grey (a null tone), not guessed.
  const unknown = draw(SpaceIcon, {
    look: { icon: "trophy", tone: null },
    name: "Family",
    size: 64,
  });
  expect(symbols(unknown, "trophy")).toHaveLength(1);
  expect(styleOf(nodes(unknown, "View")[0]!)).toMatchObject({
    width: 64,
    borderRadius: 32,
    backgroundColor: env.theme.avatar.background,
  });
  // With no icon chosen the circle is the avatar's neutral grey, not one of the Space colours.
  expect(
    styleOf(
      nodes(bare, "View").find((node) => styleOf(node).overflow === "hidden")!,
    ).backgroundColor,
  ).toBe(env.theme.avatar.background);
  // With no name yet the circle still has a letter.
  expect(text(draw(SpaceIcon, { look: null, name: " ", size: 64 }))).toBe("S");
});

test("a plain text secondary sits in the stack above the primary, and the fade grows to cover it", () => {
  useThemeKind("ios-glass");
  env.insets.bottom = 34;
  const fade = (secondary: unknown) => {
    const tree = draw(BottomAction, {
      primary: { label: "Subscribe", onPress: noop },
      ...(secondary === undefined ? {} : { secondary }),
    });
    return styleOf(
      nodes(tree, "View").find((node) =>
        String(styleOf(node).experimental_backgroundImage).startsWith(
          "linear-gradient",
        ),
      )!,
    ).height;
  };
  expect(fade(undefined)).toBe(90 + 34);
  // A glass capsule adds its 52 pt and the 8 pt gap; a text button 44 and 8.
  expect(fade({ label: "Skip", onPress: noop })).toBe(90 + 34 + 52 + 8);
  expect(
    fade({ label: "Restore purchase", onPress: noop, variant: "text" }),
  ).toBe(90 + 34 + 44 + 8);
  expect(useActionInset()).toBe(90 + 34);
  expect(useActionInset("glass")).toBe(90 + 34 + 60);
  expect(useActionInset("text")).toBe(90 + 34 + 52);
  const tree = draw(BottomAction, {
    primary: { label: "Subscribe", onPress: noop },
    secondary: { label: "Restore purchase", onPress: noop, variant: "text" },
  });
  // The text secondary has no glass behind it, and the primary's is the system button's own.
  expect(nodes(tree, "GlassView")).toHaveLength(0);
  expect(
    nodes(tree, "SwiftButton").map(
      (button) => modifierOf(button, "buttonStyle").style,
    ),
  ).toEqual(["borderless", "glassProminent"]);
  expect(
    nodes(tree, "Pressable").map((node) => node.props.accessibilityLabel),
  ).toEqual(["Restore purchase", "Subscribe"]);
  useThemeKind("android");
  expect(useActionInset("text")).toBe(80 + 34);
});
