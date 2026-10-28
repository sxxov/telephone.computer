import { expect, test } from "bun:test";
import {
  accessibilityLabelOf,
  createElement,
  env,
  everyNode,
  load,
  mount,
  nodes,
  useThemeKind,
  type Node,
} from "./ui.support";
import "./ui-list.support";

// The rows of a list replace its placeholder rows in place (OWN-6, T13): a cross-fade over the same room, never a
// hard swap, and rows that were there at first paint are drawn at once.

const ListScreen = await load("screens/ListScreen.tsx", "ListScreen");

const SKELETON = {
  density: "chat",
  leading: "avatar",
  subtitle: true,
  time: true,
  label: "Loading chats",
} as const;

const page = (overrides: r<Record<string, unknown>>) => ({
  header: { title: "Chats" },
  keyOf: (item: string) => item,
  renderItem: (item: string) => createElement("Text", { children: item }),
  ...overrides,
});

/** Waits past the reveal's two-frame start. */
const later = () => new Promise<void>((done) => setTimeout(done, 60));

const labels = (tree: unknown) =>
  everyNode(tree).map((node: r<Node>) => accessibilityLabelOf(node));

test("rows that arrive over placeholder rows fade in as the placeholders fade out, one cross-fade in the same room", async () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    env.native.motion = [];
    const list = mount(
      ListScreen,
      page({ items: [], skeleton: SKELETON, empty: { title: "No chats" } }),
    );
    list.flush();
    // Waiting: the placeholder rows are the list's empty component, one shimmer region, no timing running.
    expect(labels(list.tree)).toContain("Loading chats");
    expect(
      env.native.motion.some((line: string) => line.startsWith("timing")),
    ).toBe(false);
    list.update(
      page({ items: ["a", "b"], skeleton: undefined, empty: undefined }),
    );
    list.flush();
    // The views that fade are created in this commit, so the fade starts two frames later (a native animation
    // started in the commit that mounts its views moves none of them): the rows are drawn at 0 and the placeholder
    // at full, which is the frame before.
    expect(
      env.native.motion.some((line: string) => line.startsWith("timing")),
    ).toBe(false);
    expect(labels(list.tree), kind).toContain("Loading chats");
    await later();
    list.flush();
    // The rows are drawn, each in the reveal's fade, and the one fade of the reveal's length ran; the placeholder is
    // gone once it has finished.
    expect(
      env.native.motion.filter((line: string) => line.startsWith("timing")),
      kind,
    ).toEqual(["timing 1 native"]);
    expect(
      nodes(list.tree, "Animated.View").length,
      kind,
    ).toBeGreaterThanOrEqual(2);
    expect(labels(list.tree), kind).not.toContain("Loading chats");
    list.unmount();
  }
});

test("rows that were there at first paint are drawn at once with no fade, and an empty answer fades its empty state in", async () => {
  useThemeKind("ios");
  env.native.motion = [];
  const first = mount(ListScreen, page({ items: ["a", "b"] }));
  first.flush();
  expect(
    env.native.motion.some((line: string) => line.startsWith("timing")),
  ).toBe(false);
  first.unmount();

  const waited = mount(
    ListScreen,
    page({ items: [], skeleton: SKELETON, empty: { title: "No chats" } }),
  );
  waited.flush();
  waited.update(
    page({ items: [], skeleton: undefined, empty: { title: "No chats" } }),
  );
  waited.flush();
  await later();
  waited.flush();
  expect(
    env.native.motion.filter((line: string) => line.startsWith("timing")),
  ).toEqual(["timing 1 native"]);
  expect(labels(waited.tree)).not.toContain("Loading chats");
});
