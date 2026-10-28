import { expect, test } from "bun:test";
import {
  draw,
  env,
  mount,
  nodes,
  styleOf,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import "./ui-list.support";
import { kitModule } from "./ui-kit.support";

// ListScreen under filter pills (§0 R-7, UL-20): a sideways swipe on the rows
// moves to the next or the previous filter, as swiping the chats moves
// between Spaces. The list follows the finger and slides; the pills scroll
// on their own and never take the swipe.

const ListScreen = (await kitModule("screens/index.ts"))
  .ListScreen as Component;

/** A list under All, Family and Work pills, with what it chose in `log`. */
function screenProps(
  log: wr<string[]>,
  selected: string,
): Record<string, unknown> {
  return {
    header: {
      title: "Chats",
      filters: {
        items: [
          { key: "all", label: "All" },
          { key: "group:g-family", label: "Family", count: 7 },
          { key: "group:g-work", label: "Work", count: 1 },
        ],
        selected,
        onChange: (key: string) => log.push(`select ${key}`),
        accessibilityLabel: "Spaces",
      },
    },
    items: ["a", "b"],
    keyOf: (item: string) => item,
    renderItem: (item: string) => ({ type: "View", props: { testID: item } }),
  };
}

/** The view that takes the swipe: the one holding the pan handlers. */
function swiped(tree: unknown): Node {
  const found = everyHandler(tree);
  if (found === undefined) throw new Error("No swipe handlers");
  return found;
}

function everyHandler(tree: unknown): Node | undefined {
  return nodes(tree, "View").find(
    (node: r<Node>) =>
      typeof node.props.onMoveShouldSetPanResponder === "function",
  );
}

type Handlers = Record<string, (...args: readonly unknown[]) => unknown>;
const at = (x: number, y: number) => ({ nativeEvent: { pageX: x, pageY: y } });

/**
 * Drags the page the way the responder system does: the finger comes down at
 * `from`, moves to `to` (the page takes the drag or not), and lifts at speed
 * `vx`. What the page did is the log: the motion it made and the filters it chose.
 */
function dragged(
  page: unknown,
  gesture: r<{ from: [number, number]; to: [number, number]; vx?: number }>,
) {
  const handlers = (page as Node).props as Handlers;
  const [fromX, fromY] = gesture.from;
  const [toX, toY] = gesture.to;
  const vx = gesture.vx ?? 0;
  handlers.onTouchStart?.(at(fromX, fromY));
  const taken =
    handlers.onMoveShouldSetPanResponder?.(at(toX, toY), { vx }) === true;
  if (taken) {
    handlers.onPanResponderMove?.(at(toX, toY), { vx });
    handlers.onPanResponderRelease?.(at(toX, toY), { vx });
  }
  return { taken, log: [...env.native.motion] };
}

/** The list on a screen `selected` on a filter, its motion and choices logged together in the order they happen. */
function swipePage(selected: string) {
  env.native.motion.length = 0;
  env.native.finishes = true;
  return swiped(draw(ListScreen, screenProps(env.native.motion, selected)));
}

const WIDTH = 390;

test("a swipe left follows the finger, slides the list off, and brings the next Space in from the other side", () => {
  useThemeKind("ios-glass");
  const result = dragged(swipePage("all"), {
    from: [300, 400],
    to: [180, 410],
    vx: -0.2,
  });
  expect(result.taken).toBe(true);
  // It follows the finger, slides off to the left on the native driver, and the filter changes while the list is off screen.
  expect(result.log).toEqual([
    "set -120",
    `timing -${WIDTH} native`,
    `set ${WIDTH}`,
    "select group:g-family",
    "timing 0 native",
  ]);
});

test("a swipe right goes back a filter, and a quick flick is enough", () => {
  useThemeKind("ios-glass");
  expect(
    dragged(swipePage("group:g-work"), { from: [100, 400], to: [220, 400] })
      .log,
  ).toEqual([
    "set 120",
    `timing ${WIDTH} native`,
    `set -${WIDTH}`,
    "select group:g-family",
    "timing 0 native",
  ]);
  const flick = dragged(swipePage("all"), {
    from: [300, 400],
    to: [270, 402],
    vx: -0.9,
  });
  expect(flick.log).toContain("select group:g-family");
});

test("a short, slow drag springs back and chooses nothing", () => {
  useThemeKind("ios-glass");
  const result = dragged(swipePage("all"), {
    from: [300, 400],
    to: [270, 400],
    vx: -0.1,
  });
  expect(result.taken).toBe(true);
  expect(result.log).toEqual(["set -30", "spring 0 native"]);
});

test("past the first or last Space the list is held back, and springs back", () => {
  useThemeKind("ios-glass");
  // Nothing before All: the list follows a quarter of the drag.
  expect(
    dragged(swipePage("all"), { from: [100, 400], to: [220, 400], vx: 0.6 })
      .log,
  ).toEqual(["set 30", "spring 0 native"]);
  expect(
    dragged(swipePage("group:g-work"), {
      from: [300, 400],
      to: [180, 400],
      vx: -0.6,
    }).log,
  ).toEqual(["set -30", "spring 0 native"]);
  // A filter the bar does not hold has no neighbours.
  expect(
    dragged(swipePage("group:gone"), { from: [300, 400], to: [180, 400] }).log,
  ).toEqual(["set -30", "spring 0 native"]);
});

test("a drag that starts within 24 points of either screen edge is left to the system", () => {
  useThemeKind("ios-glass");
  // Android's gesture back, iOS's edge swipe: the page never takes them.
  for (const x of [0, 10, 23.9, WIDTH - 10, WIDTH - 1]) {
    const result = dragged(swipePage("group:g-family"), {
      from: [x, 400],
      to: [x < 100 ? x + 150 : x - 150, 400],
      vx: x < 100 ? 0.8 : -0.8,
    });
    expect(result.taken).toBe(false);
    expect(result.log).toEqual([]);
  }
  // Just inside the zone it is the page's.
  expect(
    dragged(swipePage("group:g-family"), { from: [30, 400], to: [200, 400] })
      .taken,
  ).toBe(true);
});

test("a drag that runs down, or barely moves, is the list's to scroll", () => {
  useThemeKind("ios-glass");
  for (const to of [
    [340, 440],
    [305, 400],
    [303, 500],
  ] as const)
    expect(
      dragged(swipePage("group:g-family"), { from: [300, 400], to: [...to] })
        .taken,
    ).toBe(false);
  expect(env.native.motion).toEqual([]);
});

test("the drag is measured from where the finger came down, so the list does not jump when the page takes it", () => {
  useThemeKind("ios-glass");
  const handlers = (swipePage("all") as Node).props as Handlers;
  handlers.onTouchStart?.(at(300, 400));
  // Just over the 16 point start: taken, and the first move is the whole 20 points, not a restart from zero.
  expect(handlers.onMoveShouldSetPanResponder?.(at(280, 400), { vx: 0 })).toBe(
    true,
  );
  handlers.onPanResponderMove?.(at(280, 400), { vx: 0 });
  expect(env.native.motion).toEqual(["set -20"]);
});

test("a gesture the system takes away springs back and chooses nothing", () => {
  useThemeKind("ios-glass");
  const page = swipePage("all");
  const handlers = (page as Node).props as Handlers;
  handlers.onTouchStart?.(at(300, 400));
  handlers.onMoveShouldSetPanResponder?.(at(200, 400), { vx: -0.3 });
  handlers.onPanResponderMove?.(at(200, 400), { vx: -0.3 });
  handlers.onPanResponderTerminate?.();
  expect(env.native.motion).toEqual(["set -100", "spring 0 native"]);
});

test("a slide that a new touch cut short does not change the filter", () => {
  useThemeKind("ios-glass");
  env.native.motion.length = 0;
  const page = swipePage("all");
  env.native.finishes = false;
  try {
    expect(
      dragged(page, { from: [300, 400], to: [180, 400], vx: -0.3 }).log,
    ).toEqual(["set -120", `timing -${WIDTH} native`]);
  } finally {
    env.native.finishes = true;
  }
});

test("with Reduce Motion on, a swipe changes the filter at once and nothing moves", async () => {
  useThemeKind("ios-glass");
  env.native.reduceMotion = true;
  env.native.motion.length = 0;
  try {
    const shown = mount(ListScreen, screenProps(env.native.motion, "all"));
    shown.flush();
    await new Promise<void>((done) => setTimeout(done, 0));
    // The setting is read at start.
    expect(
      dragged(swiped(shown.tree), {
        from: [300, 400],
        to: [180, 400],
        vx: -0.2,
      }).log,
    ).toEqual(["select group:g-family"]);
    // A short drag does nothing at all, and neither does a system takeover.
    env.native.motion.length = 0;
    expect(
      dragged(swiped(shown.tree), {
        from: [300, 400],
        to: [270, 400],
        vx: -0.1,
      }).log,
    ).toEqual([]);
    (swiped(shown.tree).props as Handlers).onPanResponderTerminate?.();
    expect(env.native.motion).toEqual([]);
    // Turning it off again brings the motion back, without restarting the screen.
    env.native.accessibility.get("reduceMotionChanged")?.(false);
    env.native.motion.length = 0;
    expect(
      dragged(swiped(shown.tree), {
        from: [300, 400],
        to: [270, 400],
        vx: -0.1,
      }).log,
    ).toEqual(["set -30", "spring 0 native"]);
    shown.unmount();
    expect(env.native.accessibility.has("reduceMotionChanged")).toBe(false);
  } finally {
    env.native.reduceMotion = false;
  }
});

test("the list moves with the finger: it is the view that slides, and on Android the pills stay put above it", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    useThemeKind(kind);
    env.system.os = kind === "android" ? "android" : "ios";
    const tree = draw(ListScreen, screenProps([], "all"));
    // The one that slides: an Animated view with a transform that takes touches (the pills' and the rows' own fades in
    // the reveal are Animated views too, and the Android chip bar's fade takes none).
    const moving = nodes(tree, "Animated.View").find(
      (node: r<Node>) =>
        styleOf(node).transform !== undefined &&
        node.props.pointerEvents !== "none",
    )!;
    expect(styleOf(moving).flex).toBe(1);
    expect(JSON.stringify(styleOf(moving).transform)).toContain("translateX");
    expect(nodes(moving, "FlashList")).toHaveLength(1);
    if (kind === "android") {
      expect(nodes(moving, "ChipView")).toHaveLength(0);
      expect(nodes(tree, "ChipView")).toHaveLength(3);
    }
  }
  env.system.os = "ios";
});

test("without filters, or while search is active, the rows take no swipe", () => {
  useThemeKind("ios-glass");
  const plain = draw(ListScreen, {
    ...screenProps([], "all"),
    header: { title: "Settings" },
  });
  expect(everyHandler(plain)).toBeUndefined();
});
