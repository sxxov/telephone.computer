import { expect, test } from "bun:test";
import {
  decorations,
  draw,
  env,
  load,
  nodes,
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
const InfoButton = await load("components/InfoButton.tsx", "InfoButton");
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

test("a select mark is a filled tint circle with a check when on and an outline when off, with no border", () => {
  useThemeKind("ios-glass");
  const on = draw(SelectMark, { checked: true });
  expect(styleOf(nodes(on, "View")[0]!)).toMatchObject({
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: env.theme.colors.tint,
  });
  expect(nodes(on, "Lucide:Check")).toHaveLength(1);
  const off = draw(SelectMark, { checked: false });
  const [outer, inner] = nodes(off, "View");
  expect(styleOf(outer!).backgroundColor).toBe(env.theme.colors.labelSecondary);
  expect(styleOf(inner!)).toMatchObject({
    width: 20,
    backgroundColor: env.theme.colors.surface,
  });
  expect(nodes(off, "Lucide:Check")).toHaveLength(0);
  for (const tree of [on, off]) {
    expect(decorations(tree)).toEqual([]);
    // Decoration: the row says whether it is selected.
    expect(nodes(tree, "View")[0]?.props.accessibilityElementsHidden).toBe(
      true,
    );
  }
  useThemeKind("android");
  expect(
    styleOf(nodes(draw(SelectMark, { checked: true }), "View")[0]!),
  ).toMatchObject({ width: 20, borderRadius: 4, backgroundColor: "#006971" });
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
    expect(nodes(tree, "Lucide:Check")).toHaveLength(1);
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
    expect(nodes(plain, "Lucide:Check")).toHaveLength(0);
  }
});

test("step progress fills one bar per step reached and speaks as one element", () => {
  useThemeKind("ios-glass");
  const tree = draw(StepProgress, { step: 2, total: 4 });
  const [root] = nodes(tree, "View");
  expect(root?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "progressbar",
    accessibilityLabel: "Step 2 of 4",
    accessibilityValue: { min: 1, max: 4, now: 2 },
  });
  // The bars are the shared progress bar, hidden from a screen reader.
  const bars = nodes(tree, "View").filter(
    (node) => node.props.accessibilityRole === "progressbar" && node !== root,
  );
  expect(bars).toHaveLength(4);
  expect(
    bars.map((node) => (node.props.accessibilityValue as { now: number }).now),
  ).toEqual([100, 100, 0, 0]);
  expect(nodes(tree, "View")[1]?.props.accessibilityElementsHidden).toBe(true);
  expect(text(tree)).toBe("Step 2 of 4");
  expect(decorations(tree)).toEqual([]);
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
  expect(nodes(tree, "Lucide:Mail")).toHaveLength(1);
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
  expect(nodes(title, "Lucide:Mail")).toHaveLength(0);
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
  expect(styleOf(pressable(plain, "Back"))).toMatchObject({ width: 44 });
  expect(text(plain)).toContain("Skip");
  expect(styleOf(pressable(plain, "Skip")).width).toBeUndefined();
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
  // The back button's glass, the fade's none, and one capsule more for the word.
  expect(glassViews(capsule)).toBe(glassViews(plain) + 1);
  expect(touchHeight(pressable(capsule, "Skip"))).toBeGreaterThanOrEqual(44);
  call(pressable(plain, "Skip"));
  call(pressable(capsule, "Skip"));
  expect(pressed).toEqual(["plain", "glass"]);
  useThemeKind("android");
  const flat = draw(ScreenHeader, {
    trailing: [{ label: "Skip", text: "Skip", glass: true, onPress: noop }],
  });
  expect(nodes(flat, "GlassView")).toHaveLength(0);
});

test("a segmented control is a radio group of segments, one checked, each tall enough to touch", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const chosen: string[] = [];
    const tree = draw(SegmentedControl, {
      label: "Billing period",
      options: [
        { key: "monthly", label: "Monthly" },
        { key: "yearly", label: "Yearly · Save [X]%" },
      ],
      selected: "monthly",
      onSelect: (key: string) => chosen.push(key),
    });
    const group = nodes(tree, "View").find(
      (node) => node.props.accessibilityRole === "radiogroup",
    );
    expect(group?.props.accessibilityLabel).toBe("Billing period");
    const monthly = pressable(tree, "Monthly");
    const yearly = pressable(tree, "Yearly · Save [X]%");
    expect(monthly.props).toMatchObject({
      accessibilityRole: "radio",
      accessibilityState: { checked: true },
    });
    expect(yearly.props.accessibilityState).toEqual({ checked: false });
    // A 36 pt segment keeps a 44 pt touch area.
    expect(touchHeight(yearly)).toBeGreaterThanOrEqual(44);
    call(yearly);
    expect(chosen).toEqual(["yearly"]);
    expect(nodes(tree, "GlassView").length > 0).toBe(kind.startsWith("ios"));
    expect(decorations(tree)).toEqual([]);
  }
});

test("a glass card holds its content, and a chosen selectable card has a tint ring that is not a border", () => {
  useThemeKind("ios-glass");
  const card = draw(GlassCard, { children: "Note" });
  expect(nodes(card, "GlassView")).toHaveLength(1);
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
    expect(nodes(alone, "Lucide:Check")).toHaveLength(2);
    expect(nodes(alone, "Pressable")).toHaveLength(0);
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
    // The mark, and one check per feature.
    expect(nodes(several, "Lucide:Check")).toHaveLength(3);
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
  expect(nodes(tree, "Lucide:X")).toHaveLength(1);
  expect(text(tree)).toContain("Tan");
  call(button);
  expect(removed).toEqual(["tan"]);
  expect(decorations(tree)).toEqual([]);
});

test("the letter index lists its letters in order, each jumping the list", () => {
  useThemeKind("ios-glass");
  const jumped: string[] = [];
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", "#"];
  const tree = draw(LetterIndex, {
    letters,
    onSelect: (letter: string) => jumped.push(letter),
  });
  const buttons = nodes(tree, "Pressable");
  expect(buttons.map((node) => node.props.accessibilityLabel)).toEqual(
    letters.map((letter) => `Jump to ${letter}`),
  );
  expect(styleOf(nodes(tree, "View")[0]!).width).toBe(28);
  for (const button of buttons) {
    expect(styleOf(button)).toMatchObject({ width: 28, height: 15 });
    // The strip is as dense as the system's: wide enough to touch, as tall as the letter.
    expect(button.props.hitSlop).toMatchObject({ left: 8, right: 8 });
  }
  expect(styleOf(nodes(tree, "Text")[0]!)).toMatchObject({
    fontSize: 11,
    color: env.theme.colors.tint,
  });
  call(buttons[0]!);
  call(buttons[26]!);
  expect(jumped).toEqual(["A", "#"]);
  // A pressed letter dims on iOS and ripples on Android.
  expect(pressedStyle(buttons[0]!).opacity).toBe(0.6);
  expect(buttons[0]?.props.android_ripple).toBeUndefined();
  useThemeKind("android");
  const android = nodes(
    draw(LetterIndex, { letters: ["A", "B"], onSelect: noop }),
    "Pressable",
  )[0]!;
  expect(pressedStyle(android).opacity).toBeUndefined();
  expect(android.props.android_ripple).toEqual({
    color: env.theme.tokens.pressed,
  });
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
  expect(nodes(empty.tree, "Lucide:Camera")).toHaveLength(1);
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
  expect(nodes(tree, "Lucide:Camera")).toHaveLength(0);
  expect(
    nodes(tree, "View").some(
      (node) => node.props.accessibilityLabel === "Family icon",
    ),
  ).toBe(true);
  // The chosen glyph is drawn large and again in its tile.
  expect(nodes(tree, "Lucide:Heart")).toHaveLength(2);
  expect(nodes(tree, "Lucide:House")).toHaveLength(1);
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
  for (const label of ["Blue colour", "Home icon", "Remove icon"])
    expect(touchHeight(pressable(tree, label))).toBeGreaterThanOrEqual(44);
  expect(decorations(tree)).toEqual([]);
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

test("a Space icon is a round glyph on an avatar tint, or the name's first letter until it has one", () => {
  useThemeKind("ios-glass");
  const chosen = draw(SpaceIcon, {
    look: { icon: "trophy", tone: 2 },
    name: "Family",
    size: 64,
  });
  expect(nodes(chosen, "Lucide:Trophy")).toHaveLength(1);
  expect(styleOf(nodes(chosen, "View")[0]!)).toMatchObject({
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: env.theme.avatarTints[2]?.background,
  });
  expect(decorations(chosen)).toEqual([]);
  const bare = draw(SpaceIcon, { look: null, name: "Family", size: 64 });
  expect(text(bare)).toBe("F");
  expect(nodes(bare, "Lucide:Trophy")).toHaveLength(0);
  // With no name yet the circle still has a letter.
  expect(text(draw(SpaceIcon, { look: null, name: " ", size: 64 }))).toBe("S");
});

test("the info button shows whether its note is open and keeps a 44 pt touch area", () => {
  useThemeKind("ios-glass");
  const toggled: string[] = [];
  for (const expanded of [false, true]) {
    const tree = draw(InfoButton, {
      label: "Why don't I see my contact?",
      expanded,
      onPress: () => toggled.push(String(expanded)),
    });
    const button = pressable(tree, "Why don't I see my contact?");
    expect(button.props.accessibilityState).toEqual({ expanded });
    expect(touchHeight(button)).toBeGreaterThanOrEqual(44);
    call(button);
  }
  expect(toggled).toEqual(["false", "true"]);
  expect(
    nodes(
      draw(InfoButton, { label: "x", expanded: false, onPress: noop }),
      "Lucide:Info",
    ),
  ).toHaveLength(1);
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
  // The text secondary has no glass behind it; only the primary does.
  expect(nodes(tree, "GlassView")).toHaveLength(1);
  expect(
    nodes(tree, "Pressable").map((node) => node.props.accessibilityLabel),
  ).toEqual(["Restore purchase", "Subscribe"]);
  useThemeKind("android");
  expect(useActionInset("text")).toBe(80 + 34);
});
