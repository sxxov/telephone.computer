import { expect, test } from "bun:test";
import {
  MOTION_ROLES,
  physics,
} from "../../../packages/client/messenger/src/ui/theme/motion";
import { draw, loadSource, nodes, useThemeKind } from "./conversation.support";
import { mount } from "./ui.support";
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
  // A row that enters waits for the step to open its slot (the answer's placeholder and every other row alike).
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

const PROPS = {
  answer: null,
  view: VIEW,
  onPick: () => undefined,
  onOpenSource: () => undefined,
  onRetry: () => undefined,
};

/** The layer (zIndex) of each row the sheet drew, by its key. */
function layersOf(tree: unknown): Map<unknown, number> {
  return new Map(
    nodes(tree, "Animated.View")
      .filter((node) => node.props.layout !== undefined)
      .map((node) => [
        (node as unknown as { key?: unknown }).key,
        (node.props.style as { zIndex: number }).zIndex,
      ]),
  );
}

/** A row that leaves keeps the layer of the render before; what the sheet draws after the change is what it must be under. */
function step(
  from: r<Record<string, unknown>>,
  to: r<Record<string, unknown>>,
) {
  useThemeKind("ios-glass");
  const sheet = mount(SheetOptions, { ...PROPS, ...from });
  const before = layersOf(sheet.tree);
  sheet.update({ ...PROPS, ...to });
  const after = layersOf(sheet.tree);
  const leaving = [...before].filter(([key]) => !after.has(key));
  const staying = [...after].filter(([key]) => before.has(key));
  const entering = [...after].filter(([key]) => !before.has(key));
  return { leaving, staying, entering };
}

test("forward, the ask going out: the row that leaves at the bottom draws under every row that stays, and the answer's placeholder under the rows that step", () => {
  const { leaving, staying, entering } = step({}, { asking: true });
  expect(leaving.map(([key]) => key)).toEqual([OPTIONS[2]]);
  expect(entering.map(([key]) => key)).toEqual(["answer"]);
  expect(staying.map(([key]) => key)).toEqual([OPTIONS[0], OPTIONS[1]]);
  for (const [, layer] of [...staying, ...entering])
    expect(layer).toBeGreaterThan(leaving[0]?.[1] ?? Infinity);
  for (const [, layer] of staying)
    expect(layer).toBeGreaterThan(entering[0]?.[1] ?? Infinity);
});

test("in reset, the answer going away: the row that leaves in slot 0 draws under every row that rises into it, and the newcomer under all that stay", () => {
  const { leaving, staying, entering } = step(
    { answer: "How about Friday?" },
    { answer: null },
  );
  expect(leaving.map(([key]) => key)).toEqual(["answer"]);
  expect(entering.map(([key]) => key)).toEqual([OPTIONS[2]]);
  expect(staying.map(([key]) => key)).toEqual([OPTIONS[0], OPTIONS[1]]);
  for (const [, layer] of [...staying, ...entering])
    expect(layer).toBeGreaterThan(leaving[0]?.[1] ?? Infinity);
  for (const [, layer] of staying)
    expect(layer).toBeGreaterThan(entering[0]?.[1] ?? Infinity);
});

test("a leaving row stays under the rows of every later change, however many the sheet has gone through, and an earlier row that stays draws over a later one", () => {
  useThemeKind("ios-glass");
  const sheet = mount(SheetOptions, PROPS);
  let seen = layersOf(sheet.tree);
  const states = [
    { asking: true },
    { asking: false, answer: "How about Friday?" },
    { asking: false, answer: null },
    { asking: true },
    { asking: false, answer: null },
  ];
  for (const state of states) {
    sheet.update({ ...PROPS, ...state });
    const now = layersOf(sheet.tree);
    const leaving = [...seen].filter(([key]) => !now.has(key));
    for (const [, gone] of leaving)
      for (const [, layer] of now) expect(layer).toBeGreaterThan(gone);
    // A change of the rows' keys is a new generation; the rows that stay in it are drawn in their order.
    const changed = [...now.keys()].join() !== [...seen.keys()].join();
    const stayed = [...now].filter(([key]) => seen.has(key));
    for (let at = 1; changed && at < stayed.length; at++)
      expect(stayed[at - 1]?.[1]).toBeGreaterThan(stayed[at]?.[1] ?? Infinity);
    seen = now;
  }
});
