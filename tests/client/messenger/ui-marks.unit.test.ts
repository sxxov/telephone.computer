import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  load,
  nodes,
  symbols,
  pressedStyle,
  styleOf,
  text,
  touchHeight,
  useThemeKind,
} from "./ui.support";
import { glyphOf } from "./ui-glyph.support";

const Sparkle = await load("domain/conversation/Sparkle.tsx", "Sparkle");

test("memory sparkles: none, one for one memory, two overlapping for several", () => {
  useThemeKind("ios");
  expect(draw(Sparkle, { count: 0 })).toBeNull();
  expect(symbols(draw(Sparkle, { count: 1 }), "memory")).toHaveLength(1);
  expect(symbols(draw(Sparkle, { count: 2 }), "memory")).toHaveLength(2);
  expect(symbols(draw(Sparkle, { count: 7 }), "memory")).toHaveLength(2);
  const [glyph] = symbols(draw(Sparkle, { count: 1 }), "memory");
  expect(glyph?.props).toMatchObject({
    // The mark sits on the caption-sized name line: 1em of caption words.
    size: glyphOf("caption").requested,
    tintColor: env.theme.color.accent.fill,
  });
});

test("a sparkle on the user's own bubble is drawn light, where the tint would not show", () => {
  useThemeKind("ios");
  const glyph = (tone?: string) =>
    symbols(
      draw(Sparkle, { count: 1, ...(tone === undefined ? {} : { tone }) }),
      "memory",
    )[0]?.props.tintColor;
  expect(glyph()).toBe(env.theme.color.accent.fill);
  expect(glyph("tint")).toBe(env.theme.color.accent.fill);
  // The outgoing bubble is the accent, so the sparkle on it is the accent's opposite neutral.
  expect(glyph("onBubble")).toBe(env.theme.color.text.onAccent);
});

test("a tappable sparkle is a button with a full touch area that names the memories; a plain one is an image", () => {
  useThemeKind("ios");
  const opened: string[] = [];
  const tree = draw(Sparkle, {
    count: 2,
    onPress: () => opened.push("sources"),
  });
  const [button] = nodes(tree, "Pressable");
  expect(button?.props).toMatchObject({
    accessibilityRole: "button",
    accessibilityLabel: "2 memories from this message",
  });
  const slop = button?.props.hitSlop as { top: number; left: number };
  expect(14 + slop.top * 2).toBeGreaterThanOrEqual(44);
  expect(14 + slop.left * 2).toBeGreaterThanOrEqual(44);
  (button?.props.onPress as () => void)();
  expect(opened).toEqual(["sources"]);
  expect(
    nodes(draw(Sparkle, { count: 1, onPress: () => undefined }), "Pressable")[0]
      ?.props.accessibilityLabel,
  ).toBe("1 memory from this message");
  const plain = draw(Sparkle, { count: 1 });
  expect(nodes(plain, "Pressable")).toHaveLength(0);
  expect(nodes(plain, "View")[0]?.props).toMatchObject({
    accessible: true,
    accessibilityRole: "image",
  });
  expect(touchHeight(button!)).toBeGreaterThan(0);
});

test("a sparkle gives press feedback: it dims on iOS and ripples past its glyph on Android, with a 48 dp touch area", () => {
  useThemeKind("ios");
  const ios = nodes(
    draw(Sparkle, { count: 1, onPress: () => undefined }),
    "Pressable",
  )[0]!;
  expect(pressedStyle(ios).opacity).toBe(0.6);
  expect(ios.props.android_ripple).toBeUndefined();
  useThemeKind("android");
  const android = nodes(
    draw(Sparkle, { count: 1, onPress: () => undefined }),
    "Pressable",
  )[0]!;
  expect(pressedStyle(android).opacity).toBeUndefined();
  expect(android.props.android_ripple).toEqual({
    color: env.theme.color.state.pressed,
    borderless: true,
  });
  const slop = android.props.hitSlop as { top: number; left: number };
  expect(14 + slop.top * 2).toBeGreaterThanOrEqual(48);
  expect(14 + slop.left * 2).toBeGreaterThanOrEqual(48);
});
