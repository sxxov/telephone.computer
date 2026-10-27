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

const Button = await load("controls/Button.tsx", "Button");
const IconButton = await load("controls/IconButton.tsx", "IconButton");

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];
const noop = () => undefined;

test("no surface or button draws a shadow, border or elevation, on any platform", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const tree of [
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
