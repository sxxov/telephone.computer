import { expect, test } from "bun:test";
import {
  call,
  draw,
  labelled,
  loadSource,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { createElement, decorations, env } from "./ui.support";

const PopoverFrame = await loadSource(
  "ui/components/PopoverFrame.tsx",
  "PopoverFrame",
);

// The popover primitive (C128): an iOS popover that scales in from its arrow,
// an M3 popup on Android; both close on a tap outside.

const below = {
  side: "below",
  left: 45,
  width: 300,
  edge: 318,
  anchorX: 150,
  arrowX: 150,
  maxHeight: 400,
};
const above = { ...below, side: "above", edge: 104, maxHeight: 600 };

function frame(placement: r<Record<string, unknown>> = below) {
  const calls: string[] = [];
  const motion = { opacity: 1, scale: 1 };
  const tree = draw(PopoverFrame, {
    placement,
    motion,
    label: "Message memories",
    onClose: () => calls.push("close"),
    children: createElement("View", { testID: "content" }),
  });
  return { tree, calls, motion };
}

const box = (tree: unknown): Node => nodes(tree, "Animated.View")[0]!;

test("a popover below its anchor has the arrow above its surface, and scales in from the arrow's tip", () => {
  useThemeKind("ios-glass");
  const { tree, motion } = frame();
  expect(nodes(tree, "Modal")[0]?.props).toMatchObject({
    transparent: true,
    visible: true,
    animationType: "none",
  });
  expect(styleOf(box(tree))).toMatchObject({
    position: "absolute",
    left: 45,
    width: 300,
    top: 318,
    // The animation grows from the arrow's tip: 150 pt along, at the popover's top.
    transformOrigin: [150, 0, 0],
    opacity: motion.opacity,
    transform: [{ scale: motion.scale }],
  });
  // The arrow, 20 by 9, pointing up at the anchor, comes before the surface.
  const [path] = nodes(tree, "Path");
  expect(path?.props).toMatchObject({ d: "M0 9 L10 0 L20 9 Z" });
  const arrow = nodes(box(tree), "View")[0]!;
  expect(styleOf(arrow)).toMatchObject({
    marginLeft: 140,
    width: 20,
    height: 9,
  });
  expect(arrow.props.accessible).toBe(false);
});

test("a popover above its anchor has the arrow under its surface, pointing down, and scales from the bottom", () => {
  useThemeKind("ios-glass");
  const { tree } = frame(above);
  expect(styleOf(box(tree))).toMatchObject({
    bottom: 104,
    transformOrigin: [150, "100%", 0],
  });
  expect(styleOf(box(tree)).top).toBeUndefined();
  expect(nodes(tree, "Path")[0]?.props).toMatchObject({
    d: "M0 0 L10 9 L20 0 Z",
  });
  // The surface's content scrolls within the room there is.
  expect(styleOf(nodes(tree, "ScrollView")[0]!).maxHeight).toBe(600);
});

test("a tap outside, the back button and VoiceOver's escape gesture close it, and it reads as a modal", () => {
  useThemeKind("ios-glass");
  const { tree, calls } = frame();
  const scrim = labelled(tree, "Close Message memories")[0]!;
  expect(scrim.props.accessibilityRole).toBe("button");
  expect(styleOf(scrim)).toEqual({ flex: 1 });
  call(scrim, "onPress");
  call(nodes(tree, "Modal")[0]!, "onRequestClose");
  call(box(tree), "onAccessibilityEscape");
  expect(calls).toEqual(["close", "close", "close"]);
  expect(box(tree).props).toMatchObject({
    accessibilityViewIsModal: true,
    accessibilityLabel: "Message memories",
  });
  expect(
    nodes(tree, "View").some((node) => node.props.testID === "content"),
  ).toBe(true);
});

test("the surface is a glass sheet with an arrow on iOS, and a tonal Material popup on Android; none has a shadow", () => {
  useThemeKind("ios-glass");
  const glass = frame().tree;
  expect(nodes(glass, "GlassView")).toHaveLength(1);
  expect(styleOf(nodes(glass, "GlassView")[0]!).borderTopLeftRadius).toBe(18);
  expect(decorations(glass)).toEqual([]);
  // The arrow is the sheet's opaque colour, in the current appearance.
  expect(nodes(glass, "Path")[0]?.props.fill).toBe(
    env.theme.colors.surfaceSheet,
  );
  useThemeKind("ios-dark");
  expect(nodes(frame().tree, "GlassView")).toHaveLength(1);
  useThemeKind("android");
  const android = frame().tree;
  expect(nodes(android, "GlassView")).toHaveLength(0);
  // No arrow, a tonal fill and the card radius.
  expect(nodes(android, "Path")).toHaveLength(0);
  const surface = nodes(android, "View").find(
    (node) => styleOf(node).backgroundColor === "#EFF5F6",
  );
  expect(styleOf(surface!).borderTopLeftRadius).toBe(16);
  expect(decorations(android)).toEqual([]);
  expect(text(android)).toBe("");
});
