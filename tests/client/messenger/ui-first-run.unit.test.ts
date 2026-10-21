import { expect, test } from "bun:test";
import {
  createElement,
  decorations,
  draw,
  env,
  everyNode,
  load,
  modifierOf,
  modifiersOf,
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
import { ICONS } from "../../../packages/client/messenger/src/ui/icons";

// The primitives the first run added or extended (UI-08).

const Text = await load("components/Text.tsx", "Text");
const PillButton = await load("components/PillButton.tsx", "PillButton");
const IconTile = await load("components/IconTile.tsx", "IconTile");
const PageDots = await load("components/PageDots.tsx", "PageDots");
const ProgressBar = await load("components/ProgressBar.tsx", "ProgressBar");
const AppleSignInButton = await load(
  "components/AppleSignInButton.tsx",
  "AppleSignInButton",
);
const GoogleSignInButton = await load(
  "components/GoogleSignInButton.tsx",
  "GoogleSignInButton",
);
const BottomDock = await load("components/BottomDock.tsx", "BottomDock");
const FormSection = await load("form/FormSection.tsx", "FormSection");
const FormRow = await load("form/FormRow.tsx", "FormRow");

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const noop = () => undefined;

test("text can ask for a fixed-width face, which is Menlo on iOS and monospace on Android", () => {
  useThemeKind("ios-glass");
  const [code] = nodes(
    draw(Text, { role: "largeTitle", mono: true, children: "K" }),
    "Text",
  );
  expect(styleOf(code!)).toMatchObject({ fontFamily: "Menlo", fontSize: 34 });
  const [plain] = nodes(draw(Text, { role: "body", children: "K" }), "Text");
  expect(styleOf(plain!).fontFamily).toBeUndefined();
  useThemeKind("android");
  const [android] = nodes(
    draw(Text, { role: "body", mono: true, children: "K" }),
    "Text",
  );
  expect(styleOf(android!).fontFamily).toBe("monospace");
});

test("a round tile holds a glyph or a step's number in the tint wash, and is decoration for screen readers", () => {
  useThemeKind("ios-glass");
  const glyph = draw(IconTile, { icon: "lock", round: true });
  const [tile] = nodes(glyph, "View");
  expect(tile?.props).toMatchObject({
    accessible: false,
    accessibilityElementsHidden: true,
  });
  expect(styleOf(tile!)).toMatchObject({
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: env.theme.tokens.accent,
  });
  expect(symbols(glyph, "lock")[0]?.props.size).toBe(18);
  const numbered = draw(IconTile, { label: "2", round: true, size: 28 });
  expect(text(numbered)).toBe("2");
  expect(styleOf(nodes(numbered, "View")[0]!)).toMatchObject({
    width: 28,
    borderRadius: 14,
  });
  expect(styleOf(nodes(numbered, "Text")[0]!).color).toBe(
    env.theme.tokens.foreground,
  );
  // Without `round` it is the list row's tile: 30 pt with an 8 pt radius on iOS.
  expect(
    styleOf(nodes(draw(IconTile, { icon: "lock" }), "View")[0]!),
  ).toMatchObject({
    width: 30,
    borderRadius: 8,
  });
  useThemeKind("android");
  expect(
    styleOf(nodes(draw(IconTile, { icon: "lock", round: true }), "View")[0]!),
  ).toMatchObject({ width: 36, backgroundColor: "#DCDCDC" });
});

test("the page indicator draws round dots as the platforms do, the current page's in the tint colour, and every dot is a named touch target", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const chosen: number[] = [];
    const tree = draw(PageDots, {
      count: 3,
      current: 1,
      onSelect: (page: number) => chosen.push(page),
    });
    const tabs = nodes(tree, "Pressable");
    expect(tabs.map((tab) => tab.props.accessibilityLabel)).toEqual([
      "Page 1 of 3",
      "Page 2 of 3",
      "Page 3 of 3",
    ]);
    expect(tabs.map((tab) => tab.props.accessibilityState)).toEqual([
      { selected: false },
      { selected: true },
      { selected: false },
    ]);
    for (const tab of tabs)
      expect(touchHeight(tab)).toBeGreaterThanOrEqual(env.theme.size.hit);
    const dots = tabs.map((tab) =>
      styleOf(nodes(tab.props.children, "View")[0]!),
    );
    // Every dot is the same size: the current page is told by colour, not by a stretched pill.
    expect(dots.map((dot) => dot.width)).toEqual([8, 8, 8]);
    expect(dots.map((dot) => dot.borderRadius)).toEqual([4, 4, 4]);
    expect(dots[1]?.backgroundColor).toBe(env.theme.tokens.primary);
    expect(dots[0]?.backgroundColor).toBe(env.theme.tokens.subtle);
    (tabs[2]?.props.onPress as () => void)();
    expect(chosen).toEqual([2]);
  }
});

test("every page dot gives press feedback and keeps a full touch target: it dims on iOS, ripples past the dot on Android", () => {
  useThemeKind("ios");
  const dot = nodes(
    draw(PageDots, { count: 3, current: 0, onSelect: noop }),
    "Pressable",
  )[1]!;
  expect(pressedStyle(dot).opacity).toBe(0.6);
  expect(dot.props.android_ripple).toBeUndefined();
  expect(touchHeight(dot)).toBeGreaterThanOrEqual(44);
  useThemeKind("android");
  const android = nodes(
    draw(PageDots, { count: 3, current: 0, onSelect: noop }),
    "Pressable",
  )[1]!;
  expect(pressedStyle(android).opacity).toBeUndefined();
  expect(android.props.android_ripple).toEqual({
    color: env.theme.tokens.pressed,
    borderless: true,
  });
  expect(touchHeight(android)).toBeGreaterThanOrEqual(48);
});

test("a progress bar is the native determinate bar with its percentage spoken, clamped to 0 to 100", () => {
  useThemeKind("ios-glass");
  const half = draw(ProgressBar, {
    value: 0.73,
    label: "WhatsApp import progress",
    layout: { flex: 1 },
  });
  const [bar] = nodes(half, "View");
  expect(bar?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "progressbar",
    accessibilityLabel: "WhatsApp import progress",
    accessibilityValue: { min: 0, max: 100, now: 73 },
    style: { flex: 1 },
  });
  // The system progress view in the tint, as tall as it is by itself; the screen's layout places the wrapper.
  const [view] = nodes(half, "ProgressView");
  expect(view?.props.value).toBe(0.73);
  expect(modifierOf(view!, "progressViewStyle").style).toBe("linear");
  expect(modifierOf(view!, "tint").tint).toBe(env.theme.tokens.primary);
  expect(nodes(half, "SwiftHost")[0]?.props.matchContents).toEqual({
    vertical: true,
  });
  const value = (props: r<Record<string, unknown>>) =>
    nodes(draw(ProgressBar, props), "View")[0]?.props.accessibilityValue;
  expect(value({ value: 4, label: "x" })).toMatchObject({ now: 100 });
  expect(value({ value: -1, label: "x" })).toMatchObject({ now: 0 });
  expect(
    nodes(draw(ProgressBar, { value: 4, label: "x" }), "ProgressView")[0]?.props
      .value,
  ).toBe(1);
  useThemeKind("android-dark");
  const android = draw(ProgressBar, { value: 0.25, label: "x" });
  const [linear] = nodes(android, "LinearProgress");
  expect(linear?.props).toMatchObject({
    progress: 0.25,
    color: "#EDEDED",
    trackColor: "#262626",
  });
  expect(nodes(android, "ProgressView")).toHaveLength(0);
});

test("a progress bar with no value is the native indeterminate bar: it reads as busy, with no percentage", () => {
  useThemeKind("ios-glass");
  const ios = draw(ProgressBar, { value: null, label: "WhatsApp import" });
  const [bar] = nodes(ios, "View");
  expect(bar?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "progressbar",
    accessibilityLabel: "WhatsApp import",
    accessibilityState: { busy: true },
  });
  expect(bar?.props.accessibilityValue).toBeUndefined();
  const [view] = nodes(ios, "ProgressView");
  expect("value" in (view?.props ?? {})).toBe(false);
  expect(modifierOf(view!, "progressViewStyle").style).toBe("linear");
  useThemeKind("android");
  const android = draw(ProgressBar, { value: null, label: "x" });
  expect("progress" in (nodes(android, "LinearProgress")[0]?.props ?? {})).toBe(
    false,
  );
});

test("Continue with Apple is the system's own button: the Continue wording, black on the light page and white on the dark one, as round as the primary button", () => {
  useThemeKind("ios-glass");
  const pressed: string[] = [];
  const tree = draw(AppleSignInButton, {
    onPress: () => pressed.push("apple"),
  });
  const [button] = nodes(tree, "AppleAuthenticationButton");
  expect(button?.props).toMatchObject({
    buttonType: 1,
    buttonStyle: 2,
    cornerRadius: 26,
  });
  expect(everyNode(tree)).toHaveLength(1);
  const style = styleOf(button!);
  expect(style.height).toBe(52);
  expect(style.opacity).toBe(1);
  (button?.props.onPress as () => void)();
  expect(pressed).toEqual(["apple"]);
  const busy = nodes(
    draw(AppleSignInButton, {
      onPress: () => pressed.push("again"),
      disabled: true,
    }),
    "AppleAuthenticationButton",
  )[0];
  expect(styleOf(busy!).opacity).toBe(0.5);
  (busy?.props.onPress as () => void)();
  expect(pressed).toEqual(["apple"]);
  // On the dark page it is Apple's white button, so it never sinks into the page.
  useThemeKind("ios-dark");
  const [white] = nodes(
    draw(AppleSignInButton, { onPress: noop }),
    "AppleAuthenticationButton",
  );
  expect(white?.props.buttonStyle).toBe(0);
});

test("on iOS Continue with Google is the system's Liquid Glass button with Google's G and the label, and no border", () => {
  for (const kind of ["ios-glass", "ios-dark"] as const) {
    useThemeKind(kind);
    const pressed: string[] = [];
    const tree = draw(GoogleSignInButton, {
      onPress: () => pressed.push("google"),
    });
    const [button] = nodes(tree, "SwiftButton");
    expect(modifierOf(button!, "buttonStyle").style).toBe("glass");
    expect(modifierOf(button!, "controlSize").size).toBe("large");
    expect(modifierOf(button!, "accessibilityLabel").label).toBe(
      "Continue with Google",
    );
    expect(modifierOf(button!, "disabled").disabled).toBe(false);
    expect(nodes(tree, "SwiftText").map(text)).toEqual([
      "Continue with Google",
    ]);
    expect(nodes(tree, "Path").map((path) => path.props.fill)).toEqual([
      "#4285F4",
      "#34A853",
      "#FBBC05",
      "#EA4335",
    ]);
    // Glass is the button's own look: no border, fill or shadow of the app's.
    expect(decorations(tree)).toEqual([]);
    (button?.props.onPress as () => void)();
    expect(pressed).toEqual(["google"]);
  }
  const [busy] = nodes(
    draw(GoogleSignInButton, { onPress: noop, disabled: true }),
    "SwiftButton",
  );
  expect(modifierOf(busy!, "disabled").disabled).toBe(true);
});

test("on Android Continue with Google is the bottom action's medium button: borderless, filled in the primary colour, the four-colour G (1446c8dd)", () => {
  useThemeKind("android");
  const pressed: string[] = [];
  const tree = draw(GoogleSignInButton, {
    onPress: () => pressed.push("google"),
  });
  // 56 dp tall and fully rounded (ui.md 1.10), with no border at all (§0 R-9).
  expect(styleOf(nodes(tree, "View")[0]!)).toMatchObject({
    borderRadius: 28,
    backgroundColor: env.theme.tokens.primary,
  });
  expect(styleOf(nodes(tree, "View")[0]!).borderWidth).toBeUndefined();
  const button = pressable(tree, "Continue with Google");
  expect(styleOf(button).height).toBe(56);
  expect(text(tree)).toBe("Continue with Google");
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe(
    env.theme.tokens.primaryForeground,
  );
  expect(nodes(tree, "Path").map((path) => path.props.fill)).toEqual([
    "#4285F4",
    "#34A853",
    "#FBBC05",
    "#EA4335",
  ]);
  (button.props.onPress as () => void)();
  expect(pressed).toEqual(["google"]);
  const busy = pressable(
    draw(GoogleSignInButton, { onPress: noop, disabled: true }),
    "Continue with Google",
  );
  expect(busy.props.accessibilityState).toEqual({ disabled: true });
});

test("on Android in dark mode Continue with Google follows the primary colour: near-white, borderless, the same G", () => {
  useThemeKind("android-dark");
  const tree = draw(GoogleSignInButton, { onPress: noop });
  expect(styleOf(nodes(tree, "View")[0]!)).toMatchObject({
    backgroundColor: env.theme.tokens.primary,
  });
  expect(decorations(tree)).toEqual([]);
  expect(env.theme.tokens.primary).toBe("#EDEDED");
  expect(nodes(tree, "Path")).toHaveLength(4);
  useThemeKind("android");
});

test("the bottom dock is a row of the page under the content, in flow, with no fade or overlay, kept clear of the home indicator", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const tree = draw(BottomDock, { children: "stack" });
    const [dock] = nodes(tree, "View");
    // Android keeps the bottom action rule of ui.md 1.10: 16 dp above the navigation bar.
    const edge = kind.startsWith("android") ? 16 : 8;
    expect(styleOf(dock!)).toMatchObject({
      paddingHorizontal: 16,
      paddingTop: edge,
      paddingBottom: 34 + edge,
      gap: 8,
    });
    expect(styleOf(dock!).position).toBeUndefined();
    expect(text(tree)).toBe("stack");
    expect(
      everyNode(tree).some(
        (node) => styleOf(node).experimental_backgroundImage !== undefined,
      ),
    ).toBe(false);
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(decorations(tree)).toEqual([]);
  }
});

test("no first-run primitive draws a shadow, border or elevation, on any platform", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const tree of [
      draw(PillButton, { label: "Link", icon: "add", onPress: noop }),
      draw(IconTile, { icon: "lock", round: true }),
      draw(PageDots, { count: 3, current: 0, onSelect: noop }),
      draw(ProgressBar, { value: 0.5, label: "x" }),
      draw(GoogleSignInButton, { onPress: noop }),
    ])
      expect(decorations(tree)).toEqual([]);
  }
});
