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

const Text = await load("primitives/Text.tsx", "Text");
const Button = await load("controls/Button.tsx", "Button");
const IconTile = await load("identity/IconTile.tsx", "IconTile");
const PageDots = await load("feedback/PageDots.tsx", "PageDots");
const Progress = await load("feedback/Progress.tsx", "Progress");
const AppleSignInButton = await load(
  "patterns/native/AppleSignInButton.tsx",
  "AppleSignInButton",
);
const GoogleSignInButton = await load(
  "patterns/native/GoogleSignInButton.tsx",
  "GoogleSignInButton",
);

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const noop = () => undefined;

test("text can ask for a fixed-width face, which is Menlo on iOS and monospace on Android", () => {
  useThemeKind("ios-glass");
  const [code] = nodes(
    draw(Text, { textStyle: "display", mono: true, children: "K" }),
    "Text",
  );
  expect(styleOf(code!).fontFamily).toBe("Menlo");
  const [plain] = nodes(
    draw(Text, { textStyle: "body", children: "K" }),
    "Text",
  );
  expect(styleOf(plain!).fontFamily).toBeUndefined();
  useThemeKind("android");
  const [android] = nodes(
    draw(Text, { textStyle: "body", mono: true, children: "K" }),
    "Text",
  );
  expect(styleOf(android!).fontFamily).toBe("monospace");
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
  (button?.props.onPress as () => void)();
  expect(pressed).toEqual(["apple"]);
  // While a sign-in runs it ignores a press and keeps its look: never dimmed to a grey slab beside its equal (AD0-10).
  const busy = nodes(
    draw(AppleSignInButton, {
      onPress: () => pressed.push("again"),
      disabled: true,
    }),
    "AppleAuthenticationButton",
  )[0];
  expect(styleOf(busy!).opacity).toBeUndefined();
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

test("on iOS Continue with Google is the secondary large button: a flat inset capsule with Google's G and the label, no glass, border or shadow (AD1-1)", () => {
  for (const kind of ["ios-glass", "ios-dark"] as const) {
    useThemeKind(kind);
    const pressed: string[] = [];
    const tree = draw(GoogleSignInButton, {
      onPress: () => pressed.push("google"),
    });
    const [button] = nodes(tree, "SwiftButton");
    expect(modifierOf(button!, "buttonStyle").style).toBe("plain");
    expect(
      modifiersOf(button!).map((modifier) => modifier.$type),
    ).not.toContain("glassEffect");
    expect(modifierOf(button!, "accessibilityLabel").label).toBe(
      "Continue with Google",
    );
    // The capsule: the surface's inset grey, as tall as the bottom action.
    const [row] = nodes(tree, "HStack");
    expect(modifierOf(row!, "background").style).toBe(
      env.theme.color.surface.screen.inset,
    );
    expect(modifierOf(row!, "frame").minHeight).toBe(
      env.theme.size.control.button.large,
    );
    expect(nodes(tree, "SwiftText").map(text)).toEqual([
      "Continue with Google",
    ]);
    expect(nodes(tree, "Path").map((path) => path.props.fill)).toEqual([
      "#4285F4",
      "#34A853",
      "#FBBC05",
      "#EA4335",
    ]);
    expect(decorations(tree)).toEqual([]);
    (button?.props.onPress as () => void)();
    expect(pressed).toEqual(["google"]);
  }
  // While a sign-in runs it keeps its look and ignores a press (AD0-10).
  const waiting: string[] = [];
  const [busy] = nodes(
    draw(GoogleSignInButton, {
      onPress: () => waiting.push("again"),
      disabled: true,
    }),
    "SwiftButton",
  );
  (busy?.props.onPress as () => void)();
  expect(waiting).toEqual([]);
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
    backgroundColor: env.theme.color.accent.fill,
  });
  expect(styleOf(nodes(tree, "View")[0]!).borderWidth).toBeUndefined();
  const button = pressable(tree, "Continue with Google");
  expect(styleOf(button).height).toBe(56);
  expect(text(tree)).toBe("Continue with Google");
  expect(styleOf(nodes(tree, "Text")[0]!).color).toBe(
    env.theme.color.text.onAccent,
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
    backgroundColor: env.theme.color.accent.fill,
  });
  expect(decorations(tree)).toEqual([]);
  expect(env.theme.color.accent.fill).toBe("#EDEDED");
  expect(nodes(tree, "Path")).toHaveLength(4);
  useThemeKind("android");
});

test("no first-run primitive draws a shadow, border or elevation, on any platform", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const tree of [
      draw(Button, { label: "Link", icon: "add", onPress: noop }),
      draw(IconTile, { icon: "lock", size: "row" }),
      draw(PageDots, { count: 3, selected: 0, onChange: noop }),
      draw(Progress, { value: 0.5, accessibilityLabel: "x" }),
      draw(GoogleSignInButton, { onPress: noop }),
    ])
      expect(decorations(tree)).toEqual([]);
  }
});
