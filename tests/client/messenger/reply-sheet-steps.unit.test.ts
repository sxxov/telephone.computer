import { expect, test } from "bun:test";
import {
  MOTION_ROLES,
  physics,
} from "../../../packages/client/messenger/src/ui/theme/motion";
import { draw, loadSource, nodes, useThemeKind } from "./conversation.support";
import { layoutAnimations } from "./reanimated-layout.support";
import { option } from "./suggestion-options.support";
import "./native-conversation.support";

const SheetOptions = await loadSource(
  "features/conversation/components/SheetOptions.tsx",
  "SheetOptions",
);

// The reply sheet's rows as an ask goes out and its answer comes in (R3, T13): the options step down one slot on a spring, and the
// answer arrives in the row that held its placeholder.

const OPTIONS = [
  "I can pick her up",
  "Can someone else go?",
  "Which clinic ah?",
];
const VIEW = { kind: "options", options: OPTIONS.map((text) => option(text)) };

/** The key of each row the sheet drew, top to bottom. */
function keysOf(overrides: r<Record<string, unknown>> = {}): unknown[] {
  useThemeKind("ios-glass");
  const tree = draw(SheetOptions, {
    answer: null,
    view: VIEW,
    onPick: () => undefined,
    onOpenSource: () => undefined,
    onRetry: () => undefined,
    ...overrides,
  });
  return nodes(tree, "Animated.View")
    .filter((node) => node.props.layout !== undefined)
    .map((node) => (node as unknown as { key?: unknown }).key);
}

test("a row keeps its key as the ask goes out and its answer comes in, so the options step down one slot and the answer takes the placeholder's row", () => {
  const idle = keysOf();
  expect(idle).toEqual(OPTIONS);
  // The ask is out: the answer's row is first, the options the answer will not push out keep their keys under it.
  const asking = keysOf({ asking: true });
  expect(asking).toEqual(["answer", OPTIONS[0], OPTIONS[1]]);
  // The answer arrives: the same keys, so it cross-fades in the first row and nothing else moves.
  const answered = keysOf({ answer: "How about Friday?" });
  expect(answered).toEqual(["answer", OPTIONS[0], OPTIONS[1]]);
  // The same words twice keep distinct keys.
  const twice = {
    kind: "options",
    options: [option("Same"), option("Same"), option("Other")],
  };
  expect(new Set(keysOf({ view: twice })).size).toBe(3);
});

test("the rows move on the spatial spring and fade in or out over the loading convention's cross-fade, and the sheet's own opening plays none of it", () => {
  useThemeKind("ios-glass");
  const tree = draw(SheetOptions, {
    answer: null,
    view: VIEW,
    onPick: () => undefined,
    onOpenSource: () => undefined,
    onRetry: () => undefined,
  });
  const rows = nodes(tree, "Animated.View").filter(
    (node) => node.props.layout !== undefined,
  );
  expect(rows).toHaveLength(3);
  const spring = physics(MOTION_ROLES.spatial.default);
  for (const row of rows) {
    expect(row.props.layout).toBe(layoutAnimations.LinearTransition);
    expect(row.props.entering).toBe(layoutAnimations.FadeIn);
    expect(row.props.exiting).toBe(layoutAnimations.FadeOut);
  }
  const transition = layoutAnimations.LinearTransition.calls;
  expect(transition).toContainEqual(["springify", undefined]);
  expect(transition).toContainEqual(["stiffness", spring.stiffness]);
  expect(transition).toContainEqual(["damping", spring.damping]);
  expect(transition).toContainEqual(["mass", spring.mass]);
  expect(layoutAnimations.FadeIn.calls).toContainEqual([
    "duration",
    MOTION_ROLES.loading.reveal,
  ]);
  // The answer's placeholder row waits for the step to open its slot.
  expect(layoutAnimations.FadeIn.calls).toContainEqual(["delay", 80]);
  expect(layoutAnimations.FadeOut.calls).toContainEqual([
    "duration",
    MOTION_ROLES.loading.reveal,
  ]);
  // The rows' first mount is whole: the group skips entering.
  const group = nodes(tree, "LayoutAnimationConfig");
  expect(group).toHaveLength(1);
  expect(group[0]?.props).toMatchObject({ skipEntering: true });
  // A row that leaves still fades out where it stands: exits are never skipped.
  expect(group[0]?.props.skipExiting).toBeUndefined();
});

test("an earlier row draws over a later one, so the options that step down pass over the row that is leaving and fading where it stands", () => {
  useThemeKind("ios-glass");
  const tree = draw(SheetOptions, {
    answer: null,
    view: VIEW,
    asking: true,
    onPick: () => undefined,
    onOpenSource: () => undefined,
    onRetry: () => undefined,
  });
  const order = nodes(tree, "Animated.View")
    .filter((node) => node.props.layout !== undefined)
    .map((node) => (node.props.style as { zIndex: number }).zIndex);
  expect(order).toHaveLength(3);
  expect(order[0]).toBeGreaterThan(order[1] ?? Infinity);
  expect(order[1]).toBeGreaterThan(order[2] ?? Infinity);
});
