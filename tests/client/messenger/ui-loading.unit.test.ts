import { expect, test } from "bun:test";
import { loaderState } from "../../../packages/client/messenger/src/ui/feedback/loaderGate";
import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";
import { MOTION_ROLES } from "../../../packages/client/messenger/src/ui/theme/motion";
import type { Scheme } from "../../../packages/client/messenger/src/ui/theme/spec";
import {
  drawnSpec,
  laid,
  luminance,
  PLATFORMS,
  SCHEMES,
  type Platform,
  type Rgba,
} from "./ui-colour.support";
import {
  draw,
  env,
  everyNode,
  load,
  mount,
  nodes,
  styleOf,
  useThemeKind,
  type Component,
  type Node,
  type ThemeKind,
} from "./ui.support";

// The loading convention (OWN-6, C145, T13): skeletons in the final geometry, one shimmer, a loader that never
// flashes, and a reveal that cross-fades in place. And the roles it and OWN-4 and OWN-8 add to the theme.

const Skeleton = (await load(
  "feedback/Skeleton.tsx",
  "Skeleton",
)) as unknown as Record<string, Component>;
const Shimmer = await load("feedback/Shimmer.tsx", "Shimmer");
const Reveal = await load("feedback/Reveal.tsx", "Reveal");
const Loader = await load("feedback/Loader.tsx", "Loader");
const Filters = await load("screens/header/Filters.tsx", "Filters");
const RowSkeleton = await load("lists/RowSkeleton.tsx", "RowSkeleton");
const KINDS: readonly ThemeKind[] = [
  "ios",
  "ios-dark",
  "android",
  "android-dark",
];
const { surface, skeleton } = COLOR_ROLES;
const RULE = MOTION_ROLES.loading.loader;
const ONE: { busySince: number | null; shownSince: number | null } = {
  busySince: null,
  shownSince: null,
};

/** How far apart two opaque colours are in lightness, as a luminance ratio (at least 1). */
function step(a: r<Rgba>, b: r<Rgba>): number {
  const [high, low] = [luminance(a), luminance(b)].sort(
    (x: number, y: number) => y - x,
  );
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

const drawn = (
  platform: Platform,
  scheme: Scheme,
  spec: typeof surface.plain,
) => drawnSpec(platform, scheme, spec);

test("the conversation's ladder runs canvas, bubble, reply, lightest on top, in both looks on both platforms, each step one the eye sees (OWN-4, T14)", () => {
  const { canvas, bubble, reply } = surface.conversation;
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES) {
      const where = `${platform} ${scheme}`;
      const [c, b, r] = [
        drawn(platform, scheme, canvas),
        drawn(platform, scheme, bubble),
        drawn(platform, scheme, reply),
      ];
      expect(luminance(b), where).toBeGreaterThan(luminance(c));
      expect(luminance(r), where).toBeGreaterThan(luminance(b));
      expect(step(b, c), `${where} bubble on canvas`).toBeGreaterThanOrEqual(
        1.1,
      );
      expect(step(r, b), `${where} reply on bubble`).toBeGreaterThanOrEqual(
        1.1,
      );
    }
  // The values the owner's review names, as pure greys.
  expect(drawn("ios", "light", canvas)).toEqual([229, 229, 229, 1]);
  expect(drawn("ios", "light", bubble)).toEqual([242, 242, 242, 1]);
  expect(drawn("ios", "light", reply)).toEqual([255, 255, 255, 1]);
  expect(drawn("android", "dark", canvas)).toEqual([0, 0, 0, 1]);
  expect(drawn("android", "dark", bubble)).toEqual([28, 28, 28, 1]);
  expect(drawn("android", "dark", reply)).toEqual([48, 48, 48, 1]);
});

test("a top app bar with content under it is one step lighter than its page in both looks, never darker as light's was (OWN-8)", () => {
  const pairs = [
    [surface.screen.base, surface.bar.screen],
    [surface.modal.base, surface.bar.modal],
    [surface.conversation.canvas, surface.bar.conversation],
  ] as const;
  // The scrolled bar is Android's top app bar: iOS's bars are the system's.
  for (const scheme of SCHEMES)
    for (const [page, bar] of pairs) {
      const where = `android ${scheme}`;
      expect(luminance(drawn("android", scheme, bar)), where).toBeGreaterThan(
        luminance(drawn("android", scheme, page)),
      );
    }
  // Not the near-white band the owner rejected: in light the page bar is the owner's #F2F2F2, the same step as the conversation's.
  expect(drawn("android", "light", surface.bar.screen)).toEqual([
    242, 242, 242, 1,
  ]);
  // The conversation's bar steps to the bubble tone: #F2F2F2 in light, #262626 in dark on Android.
  expect(drawn("android", "light", surface.bar.conversation)).toEqual([
    242, 242, 242, 1,
  ]);
});

test("a placeholder stands for ink: the label colour at 10 % in light and 14 % in dark, so it is darker than its surface in light and lighter in dark, on every surface it is drawn on", () => {
  const onSurfaces = [
    surface.screen.base,
    surface.screen.raised,
    surface.modal.raised,
    surface.conversation.canvas,
    surface.conversation.bubble,
    surface.conversation.reply,
  ];
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES)
      for (const under of onSurfaces) {
        const ink = laid(platform, scheme, skeleton.ink, under);
        const base = drawn(platform, scheme, under);
        const where = `${platform} ${scheme}`;
        if (scheme === "light")
          expect(luminance(ink), where).toBeLessThan(luminance(base));
        else expect(luminance(ink), where).toBeGreaterThan(luminance(base));
        // A pure grey, never tinted.
        expect(new Set(ink.slice(0, 3).map(Math.round)).size, where).toBe(1);
      }
});

test("the loader comes up only after 300 ms of waiting, and stays at least 500 ms once it has", () => {
  // A quick answer: never shown.
  let state = loaderState(true, ONE, 0, RULE);
  expect(state.visible).toBe(false);
  expect(state.recheckIn).toBe(RULE.showAfter);
  state = loaderState(true, state.times, RULE.showAfter - 1, RULE);
  expect(state.visible).toBe(false);
  state = loaderState(false, state.times, RULE.showAfter - 1, RULE);
  expect(state.visible).toBe(false);
  expect(state.times).toEqual(ONE);
  // A long one: shown at 300 ms, and it stays while waiting.
  state = loaderState(true, ONE, 1000, RULE);
  state = loaderState(true, state.times, 1000 + RULE.showAfter, RULE);
  expect(state.visible).toBe(true);
  state = loaderState(true, state.times, 5000, RULE);
  expect(state.visible).toBe(true);
  // The answer comes 100 ms after it came up: it stays until 500 ms.
  const up = 1000 + RULE.showAfter;
  state = loaderState(false, state.times, up + 100, RULE);
  expect(state.visible).toBe(true);
  expect(state.recheckIn).toBe(RULE.minShown - 100);
  state = loaderState(false, state.times, up + RULE.minShown, RULE);
  expect(state.visible).toBe(false);
  expect(state.times).toEqual(ONE);
});

test("a line is one line of its style at the text size now on the device, with a round ink bar the height of the letters, and the seeded widths are 92, 74 and 56 %", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const style = env.theme.textStyle.body.rn;
    for (const [seed, width] of [
      [0, "92%"],
      [1, "74%"],
      [2, "56%"],
    ] as const) {
      const tree = draw(Skeleton.Line!, { textStyle: "body", seed }) as Node;
      expect(styleOf(nodes(tree, "View")[0]!).width, kind).toBe(width);
    }
    // At the default size the box is the style's line height and the bar is the letters' height, centred, with round ends.
    const tree = draw(Skeleton.Line!, { textStyle: "body" }) as Node;
    const [box, bar] = nodes(tree, "View");
    expect(styleOf(box!).height, kind).toBe(style.lineHeight);
    const letters = 0.71 * style.fontSize;
    expect(styleOf(bar!).height, kind).toBeCloseTo(letters, 5);
    expect(styleOf(bar!).top, kind).toBeCloseTo(
      (style.lineHeight - letters) / 2,
      5,
    );
    expect(styleOf(bar!).borderRadius, kind).toBe(env.theme.radius.control);
    expect(styleOf(bar!).backgroundColor, kind).toBe(
      env.theme.color.skeleton.ink,
    );
    // At a larger text size the box grows with the text, as the line it stands for does.
    env.window.fontScale = 1.3;
    const large = draw(Skeleton.Line!, { textStyle: "body" }) as Node;
    expect(
      styleOf(nodes(large, "View")[0]!).height as number,
      kind,
    ).toBeGreaterThan(style.lineHeight);
    env.window.fontScale = 1;
  }
});

test("a circle is an avatar's size and a block its own, both ink round to their shape", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const size of ["chatRow", "list", "inline"] as const) {
      const tree = draw(Skeleton.Circle!, { size }) as Node;
      const at = env.theme.size.avatar[size];
      expect(styleOf(nodes(tree, "View")[0]!), `${kind} ${size}`).toMatchObject(
        {
          width: at,
          height: at,
          borderRadius: at / 2,
        },
      );
    }
    const block = draw(Skeleton.Block!, {
      width: 120,
      height: 80,
      corner: "thumbnail",
    }) as Node;
    expect(styleOf(nodes(block, "View")[0]!), kind).toMatchObject({
      width: 120,
      height: 80,
      borderRadius: env.theme.radius.thumbnail,
    });
  }
});

test("a skeleton row is the row's own height, avatar and padding, so the row that replaces it is the same size", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    for (const density of ["chat", "contact"] as const) {
      const tree = draw(RowSkeleton, {
        density,
        leading: "avatar",
        subtitle: true,
        time: density === "chat",
      }) as Node;
      const [body] = nodes(tree, "View").filter(
        (node: r<Node>) => styleOf(node).minHeight !== undefined,
      );
      const role = density === "chat" ? "chatRow" : "list";
      expect(styleOf(body!).minHeight, `${kind} ${density}`).toBe(
        kind.startsWith("ios")
          ? density === "chat"
            ? 76
            : 60
          : density === "chat"
            ? 72
            : 72,
      );
      expect(
        nodes(tree, "View").some(
          (node: r<Node>) =>
            styleOf(node).width === env.theme.size.avatar[role] &&
            styleOf(node).height === env.theme.size.avatar[role],
        ),
        `${kind} ${density} avatar`,
      ).toBe(true);
    }
  }
});

test("the shimmer sweeps one band across every skeleton once the system has said it does not reduce motion, and breathes under Reduce Motion; nothing runs after it unmounts", async () => {
  for (const reduce of [false, true]) {
    useThemeKind("ios");
    env.native.reduceMotion = reduce;
    env.native.motion = [];
    const shimmer = mount(Shimmer, {
      children: draw(Skeleton.Line!, { textStyle: "body" }),
    });
    // The setting was asked when the kit loaded and is asked again as the shimmer mounts: the answer may switch the mode once.
    shimmer.flush();
    await Promise.resolve();
    await Promise.resolve();
    shimmer.flush();
    // Each mode is one looping animation on the shared clock.
    expect(
      env.native.motion.filter((line: string) => line === "loop start"),
      String(reduce),
    ).not.toHaveLength(0);
    shimmer.unmount();
    expect(env.native.motion, String(reduce)).toContain("loop stop");
  }
  env.native.reduceMotion = false;
});

test("a reveal draws content at once when it was there at first paint, and cross-fades a skeleton into it in place when it arrives", () => {
  useThemeKind("ios");
  env.native.motion = [];
  const skeletonView = draw(Skeleton.Line!, { textStyle: "body" });
  const content = { type: "Text", props: { children: "Hello" } };
  const first = mount(Reveal, {
    ready: true,
    skeleton: skeletonView,
    children: content,
  });
  first.flush();
  expect(
    env.native.motion.some((line: string) => line.startsWith("timing")),
  ).toBe(false);

  const waited = mount(Reveal, {
    ready: false,
    skeleton: skeletonView,
    children: content,
  });
  waited.flush();
  // Waiting: the skeleton only, the content not drawn.
  expect(nodes(waited.tree, "Text")).toHaveLength(0);
  expect(nodes(waited.tree, "View").length).toBeGreaterThan(1);
  const realTimeout = globalThis.setTimeout;
  const timers: (() => void)[] = [];
  globalThis.setTimeout = ((run: () => void) =>
    timers.push(run)) as unknown as typeof setTimeout;
  try {
    waited.update({ ready: true, skeleton: skeletonView, children: content });
    waited.flush();
    // The views that fade are mounted first (the skeleton still whole over the content at zero), and the fade is not started with
    // them: a native-driven animation started before its views attach runs on nothing, and a changed row of a busy launch cut in.
    expect(nodes(waited.tree, "Animated.View")).toHaveLength(2);
    expect(
      env.native.motion.filter((line: string) => line.startsWith("timing")),
    ).toEqual([]);
    // Two frames later the fade is one timing of the reveal's length on the native driver, and the skeleton is gone after it.
    for (const run of timers.splice(0)) run();
    waited.flush();
  } finally {
    globalThis.setTimeout = realTimeout;
  }
  expect(
    env.native.motion.filter((line: string) => line.startsWith("timing")),
  ).toEqual(["timing 1 native"]);
  expect(nodes(waited.tree, "Animated.View")).toHaveLength(1);
  expect(nodes(waited.tree, "Text")).toHaveLength(1);
});

test("a loader keeps its room: it is drawn, hidden from a screen reader, while it is not showing", () => {
  useThemeKind("android");
  const idle = mount(Loader, { busy: false, label: "Reading…" });
  idle.flush();
  const [root] = nodes(idle.tree, "View");
  expect(styleOf(root!).opacity).toBe(0);
  expect(root?.props.importantForAccessibility).toBe("no-hide-descendants");
});

test("a transient notice's inverse surface is apart from the primary fill in both looks, and its words and action read on it (OWN-1, T17)", () => {
  const { inverse, accent } = COLOR_ROLES;
  for (const platform of PLATFORMS)
    for (const scheme of SCHEMES) {
      const where = `${platform} ${scheme}`;
      const container = drawn(platform, scheme, inverse.surface);
      // It is not the primary button's fill: by at least 20 levels of grey, which the old snackbar (the primary itself) was not.
      expect(
        Math.abs(container[0] - drawn(platform, scheme, accent.fill)[0]),
        where,
      ).toBeGreaterThanOrEqual(10);
      for (const words of [inverse.onSurface, inverse.action])
        expect(
          step(drawn(platform, scheme, words), container),
          where,
        ).toBeGreaterThanOrEqual(4.5);
    }
});

test("pills that arrive once the bar is on screen fade in over the bar as it was: both drawn for the fade, the new one started two frames after its commit, then the new one alone; a bar that is whole at first paint draws one (C146, T13)", () => {
  useThemeKind("android");
  const realTimeout = globalThis.setTimeout;
  const timers: (() => void)[] = [];
  globalThis.setTimeout = ((run: () => void) =>
    timers.push(run)) as unknown as typeof setTimeout;
  env.native.motion = [];
  const all = { key: "all", label: "All", count: 15 };
  const bar = (items: readonly object[], add?: object) => ({
    bar: {
      items,
      selected: "all",
      onChange: () => undefined,
      accessibilityLabel: "Spaces",
      ...(add === undefined ? {} : { add }),
    },
  });
  try {
    const mounted = mount(Filters, bar([all]));
    mounted.flush();
    expect(nodes(mounted.tree, "ComposeHost")).toHaveLength(1);
    expect(nodes(mounted.tree, "ChipView")).toHaveLength(1);
    // Two Spaces and New Space come: the bar as it was stays, the whole new bar is drawn over it, not yet fading.
    mounted.update(
      bar(
        [
          all,
          { key: "a", label: "Falcon team", count: 15 },
          { key: "b", label: "Family", count: 2 },
        ],
        { label: "New Space", onPress: () => undefined },
      ),
    );
    mounted.flush();
    expect(nodes(mounted.tree, "ComposeHost")).toHaveLength(2);
    expect(nodes(mounted.tree, "ChipView")).toHaveLength(4);
    // The incoming bar is one layer composited off screen, so the pills already drawn keep their pixels under it.
    expect(
      everyNode(mounted.tree).filter(
        (node: r<Node>) => node.props.needsOffscreenAlphaCompositing === true,
      ),
    ).toHaveLength(1);
    // It is mounted at zero opacity, never whole for a frame before it fades.
    const layer = everyNode(mounted.tree).find(
      (node: r<Node>) => node.props.needsOffscreenAlphaCompositing === true,
    );
    expect(layer?.props.style).toContainEqual({ opacity: 0 });
    expect(
      env.native.motion.filter((line: string) => line.startsWith("timing")),
    ).toEqual([]);
    // Two frames after the commit the fade is one timing on the UI thread (the JS driver stalled with the page's own work on a
    // launch and cut the pills in whole, LAUNCH-7): the layer is mounted at 0 and the timing is the only thing that moves it.
    for (const run of timers.splice(0)) run();
    mounted.flush();
    expect(
      env.native.motion.filter((line: string) => line.startsWith("timing")),
    ).toEqual(["timing 1 ui"]);
    expect(
      env.native.motion.filter((line: string) => line.startsWith("set")),
    ).toEqual([]);
    // The fade is over, but the new bar stays on top, whole, while the one under it is brought up to date: the two are
    // never swapped in one commit (the pills blinked at that swap on a slow launch).
    expect(nodes(mounted.tree, "ComposeHost")).toHaveLength(2);
    expect(nodes(mounted.tree, "ChipView")).toHaveLength(6);
    // Then the top one is taken away, and the bar that stays is the new one.
    for (const run of timers.splice(0)) run();
    mounted.flush();
    expect(nodes(mounted.tree, "ComposeHost")).toHaveLength(1);
    expect(nodes(mounted.tree, "ChipView")).toHaveLength(3);
    mounted.unmount();
  } finally {
    globalThis.setTimeout = realTimeout;
    useThemeKind("ios");
  }
});
