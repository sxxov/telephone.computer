import { expect, test } from "bun:test";
import { hitSlopFor } from "../../../packages/client/messenger/src/ui/primitives/hit";
import { pressFeedback } from "../../../packages/client/messenger/src/ui/primitives/press";
import {
  createElement,
  decorations,
  draw,
  env,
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
  themeOf,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";

const GlassSurface = await load(
  "domain/conversation/parts/GlassSurface.tsx",
  "GlassSurface",
);
const Button = await load("controls/Button.tsx", "Button");
const IconButton = await load("controls/IconButton.tsx", "IconButton");

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const noop = () => undefined;

test("glass is the native iOS 26 effect with its content inside it", () => {
  useThemeKind("ios");
  const content = createElement("View", { testID: "content" });
  const tree = draw(GlassSurface, { radius: 22, children: content });
  const [glass] = nodes(tree, "GlassView");
  expect(glass?.props).toMatchObject({ glassEffectStyle: "regular" });
  expect(styleOf(glass!)).toMatchObject({
    borderTopLeftRadius: 22,
    overflow: "hidden",
  });
  // The content is the glass's own child, not a sibling over a layer that cannot take a touch.
  expect(nodes(glass?.props.children, "View")[0]?.props.testID).toBe("content");
  expect(glass?.props.pointerEvents).toBeUndefined();
  expect(glass?.props.accessibilityElementsHidden).toBeUndefined();
  expect(glass?.props.tintColor).toBeUndefined();
  expect(styleOf(glass!).backgroundColor).toBeUndefined();
});

test("iOS draws glass in light and in dark, and leaves Reduce Transparency to the system", () => {
  for (const kind of ["ios", "ios-dark"] as const) {
    useThemeKind(kind);
    const tree = draw(GlassSurface, { children: "x" });
    expect(nodes(tree, "GlassView")).toHaveLength(1);
    // No opaque stand-in is drawn behind it.
    expect(styleOf(nodes(tree, "GlassView")[0]!).backgroundColor).toBe(
      undefined,
    );
  }
});

test("on Android a glass surface is a Material tonal surface, the ladder's quiet fill, in light and in dark", () => {
  for (const kind of ["android", "android-dark"] as const) {
    useThemeKind(kind);
    const tree = draw(GlassSurface, {});
    expect(nodes(tree, "GlassView")).toHaveLength(0);
    expect(styleOf(nodes(tree, "View")[0]!).backgroundColor).toBe(
      env.theme.color.surface.screen.inset,
    );
  }
});

test("no surface or button draws a shadow, border or elevation, on any platform", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const tree of [
      draw(GlassSurface, { children: "x" }),
      draw(Button, { label: "Continue", emphasis: "primary", onPress: noop }),
      draw(Button, { label: "Skip", emphasis: "secondary", onPress: noop }),
      draw(IconButton, {
        icon: "search",
        accessibilityLabel: "Search",
        onPress: noop,
      }),
    ])
      expect(decorations(tree)).toEqual([]);
  }
});

test("a surface takes one radius for all corners, or each corner's own, and a placement", () => {
  useThemeKind("android");
  const rounded = draw(GlassSurface, {
    radius: { topLeft: 28, topRight: 28, bottomRight: 0, bottomLeft: 0 },
    layout: { position: "absolute", left: 0, right: 0, bottom: 0 },
  });
  expect(styleOf(nodes(rounded, "View")[0]!)).toMatchObject({
    borderTopLeftRadius: 28,
    borderBottomLeftRadius: 0,
    position: "absolute",
    bottom: 0,
  });
  useThemeKind("ios");
  const glass = draw(GlassSurface, {
    radius: 20,
    layout: { position: "absolute", left: 0, right: 0, bottom: 0 },
  });
  expect(styleOf(nodes(glass, "GlassView")[0]!)).toMatchObject({
    borderTopLeftRadius: 20,
    position: "absolute",
    bottom: 0,
  });
});

test("the touch area reaches 44 pt on iOS and 48 dp on Android, from the theme", () => {
  useThemeKind("ios");
  expect(hitSlopFor(env.theme, { height: 32 })).toEqual({
    top: 6,
    bottom: 6,
    left: 0,
    right: 0,
  });
  expect(hitSlopFor(env.theme, { width: 20, height: 44 })).toEqual({
    top: 0,
    bottom: 0,
    left: 12,
    right: 12,
  });
  expect(hitSlopFor(env.theme, { height: 60 })).toEqual({
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  });
  useThemeKind("android");
  expect(hitSlopFor(env.theme, { height: 32 })).toEqual({
    top: 8,
    bottom: 8,
    left: 0,
    right: 0,
  });
  expect(hitSlopFor(env.theme, { width: 20, height: 28 })).toEqual({
    top: 10,
    bottom: 10,
    left: 14,
    right: 14,
  });
});

test("press feedback: iOS highlights a pressed row and dims anything else, Android ripples in the pressed state layer", () => {
  const box = { height: 44 };
  useThemeKind("ios");
  const row = pressFeedback(env.theme, box, { row: true });
  expect(row.style({ pressed: false })).toEqual([box]);
  expect(row.style({ pressed: true })).toEqual([
    box,
    { backgroundColor: env.theme.color.state.pressed },
  ]);
  expect(row.android_ripple).toBeUndefined();
  const control = pressFeedback(env.theme, box);
  expect(control.style({ pressed: true })).toEqual([box, { opacity: 0.6 }]);
  useThemeKind("ios-dark");
  expect(
    pressFeedback(env.theme, box, { row: true }).style({ pressed: true }),
  ).toEqual([box, { backgroundColor: env.theme.color.state.pressed }]);
  // The highlight is the app's own pure grey pair, so it adapts to dark by itself: the ladder's
  // highlight step, a step past the fill and the avatar's grey (AD0-13).
  expect<unknown>(env.theme.color.state.pressed).toEqual({
    dynamic: { light: "#D8D8D8", dark: "#3A3A3A" },
  });
  for (const kind of ["android", "android-dark"] as const) {
    useThemeKind(kind);
    const ripple = pressFeedback(env.theme, box, { row: true });
    // No dimming and no highlight: the ripple is the feedback.
    expect(ripple.style({ pressed: true })).toEqual([box]);
    expect(ripple.android_ripple).toEqual({
      color: env.theme.color.state.pressed,
    });
    expect(
      pressFeedback(env.theme, box, {
        ripple: env.theme.color.state.pressedOnAccent,
        borderless: true,
      }).android_ripple,
    ).toEqual({
      color: env.theme.color.state.pressedOnAccent,
      borderless: true,
    });
  }
  // Material's pressed state layer is 10% of the foreground colour.
  expect(themeOf("android").color.state.pressed).toBe("rgba(23,23,23,0.10)");
  expect(themeOf("android-dark").color.state.pressed).toBe(
    "rgba(237,237,237,0.10)",
  );
});
