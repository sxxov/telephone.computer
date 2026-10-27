import { expect, test } from "bun:test";
import {
  createElement,
  draw,
  env,
  load,
  modifierOf,
  nodes,
  styleOf,
  useThemeKind,
} from "./ui.support";

// The kit pieces DR-08 part B added for the chat, conversation and search
// screens (ui.md 1.10): the one native fade, and the symbols the screens
// folded into the icon table.

const FadeOut = await load("domain/conversation/parts/FadeOut.tsx", "FadeOut");
const { ICONS } =
  await import("../../../packages/client/messenger/src/ui/icons");
const { BAR_SYMBOLS } =
  await import("../../../packages/client/messenger/src/ui/symbols");

test("the fade is a native vector gradient from clear to the token's own colour, taking no touches and hidden from screen readers", () => {
  useThemeKind("android");
  const tree = draw(FadeOut, { to: "bubbleIn" });
  const [svg] = nodes(tree, "Svg");
  expect(svg?.props).toMatchObject({
    pointerEvents: "none",
    accessibilityElementsHidden: true,
  });
  const stops = nodes(tree, "Stop").map((stop) => [
    stop.props.stopColor,
    stop.props.stopOpacity,
  ]);
  const colour = env.theme.color.surface.conversation.bubble;
  expect(stops).toEqual([
    [colour, 0],
    [colour, 1],
  ]);
});

test("Remember this's cloud and the chats glyph are in the icon table, and the cloud is drawn for the bar at start", () => {
  // Memories and Remember this share the owner's cloud; no sparkle (AD0-33).
  expect(ICONS.memory).toEqual({ ios: "cloud", android: "cloud" });
  expect(ICONS.chats).toEqual({
    ios: "bubble.left.and.bubble.right",
    android: "forum",
  });
  expect(BAR_SYMBOLS).toContain("memory");
});
