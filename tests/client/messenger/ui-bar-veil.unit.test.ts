import { expect, test } from "bun:test";
import {
  createElement,
  env,
  mount,
  nodes,
  styleOf,
  useThemeKind,
  type Component,
  type Node,
  type ThemeKind,
} from "./ui.support";
import { kitModule } from "./ui-kit.support";

// The iOS bar's veil follows the page's scroll offset (W5-home; the owner's walkthrough of 2026-10-29: the home page's
// top gradient did not move with the rest of the scrollable content). The bar's height reaches the page only when the
// system reports it, which it does not while the large title collapses, so the veil is placed from the offset the list
// reports, a frame at a time; nothing here reads a height report (the test has none).

const ListScreen = (await kitModule("screens/index.ts"))
  .ListScreen as Component;

const noop = () => undefined;

function onPlatform(kind: ThemeKind) {
  useThemeKind(kind);
  env.system.os = kind.startsWith("android") ? "android" : "ios";
}

/** The Chats header: a large title with the bar's own search and the pills. */
const props = {
  header: {
    title: "Chats",
    search: { value: "", onChange: noop, placeholder: "Search chats" },
    filters: {
      items: [{ key: "all", label: "All" }],
      selected: "all",
      onChange: noop,
      accessibilityLabel: "Spaces",
    },
  },
  searchResults: createElement("View", { testID: "results" }),
  items: ["Mum"],
  keyOf: (name: string) => name,
  renderItem: (name: string) => createElement("Text", { children: name }),
};

type Interpolated = {
  interpolation: {
    inputRange: number[];
    outputRange: number[];
    extrapolate?: string;
  };
  current: number;
};

/** The veil's two parts: the field's band that rides the bar's bottom, and the band above it that fades in. */
function veil(tree: unknown) {
  const parts = nodes(tree, "Animated.View").filter(
    (node: r<Node>) => node.props.pointerEvents === "none",
  );
  const rides = parts.find(
    (node: r<Node>) => styleOf(node).transform !== undefined,
  );
  const above = parts.find(
    (node: r<Node>) => styleOf(node).transform === undefined,
  );
  return {
    rides:
      rides === undefined
        ? undefined
        : (
            (styleOf(rides).transform as { translateY: Interpolated }[])[0] as {
              translateY: Interpolated;
            }
          ).translateY,
    aboveOpacity:
      above === undefined
        ? undefined
        : (styleOf(above).opacity as unknown as Interpolated),
    aboveHeight: above === undefined ? undefined : styleOf(above).height,
  };
}

/** The list reports it scrolled to this raw offset (negative while the large title shows: the bar's height, counted from the top). */
function scrolled(list: r<ReturnType<typeof mount>>, y: number) {
  const [rows] = nodes(list.tree, "FlashList");
  (rows!.props.onScroll as (event: unknown) => void)({
    nativeEvent: { contentOffset: { y } },
  });
  list.update(props);
}

// The measures at the default text size and a 54 pt status inset: the large bar is 54 + 44 + 62 + the field's 54, the
// collapsed one 54 + 44 + 10 + 54, and the field's band is 54 tall.
const LARGE = 214;
const COLLAPSED = 162;
const FIELD = 54;

test("at rest the veil is over the field's room under the large title, and nothing is above it", () => {
  onPlatform("ios");
  const list = mount(ListScreen, props);
  list.flush();
  const { rides, aboveOpacity, aboveHeight } = veil(list.tree);
  expect(rides?.interpolation).toEqual({
    inputRange: [-LARGE, -COLLAPSED],
    outputRange: [LARGE - FIELD, COLLAPSED - FIELD],
    extrapolate: "clamp",
  });
  expect(rides?.current).toBe(LARGE - FIELD);
  // The large title is drawn under the page's content: the band over the status bar and the title row stays clear of it.
  expect(aboveOpacity?.current).toBe(0);
  expect(aboveHeight).toBe(COLLAPSED - FIELD);
});

test("the veil rides the bar's bottom as the list scrolls, with no report of the bar's height: from under the large title to under the bar row, and the band above fades in at the end", () => {
  onPlatform("ios");
  const list = mount(ListScreen, props);
  list.flush();
  scrolled(list, -LARGE);
  expect(veil(list.tree).rides?.current).toBe(LARGE - FIELD);
  // Half-way through the collapse (the bar 26 pt shorter): the veil is 26 pt higher.
  scrolled(list, -(LARGE - 26));
  expect(veil(list.tree).rides?.current).toBe(LARGE - FIELD - 26);
  expect(veil(list.tree).aboveOpacity?.current).toBe(0);
  // The last points of the collapse bring the band over the status bar and the title row in.
  scrolled(list, -(COLLAPSED + 4));
  expect(veil(list.tree).aboveOpacity?.current).toBeGreaterThan(0);
  expect(veil(list.tree).aboveOpacity?.current).toBeLessThan(1);
  // Collapsed and beyond (the rows scrolled far): the band rests under the bar row and the one above is whole.
  scrolled(list, -COLLAPSED);
  expect(veil(list.tree).rides?.current).toBe(COLLAPSED - FIELD);
  expect(veil(list.tree).aboveOpacity?.current).toBe(1);
  scrolled(list, 900);
  expect(veil(list.tree).rides?.current).toBe(COLLAPSED - FIELD);
  expect(veil(list.tree).aboveOpacity?.current).toBe(1);
  // Pulled down past the rest (a rubber band): it stays at rest.
  scrolled(list, -LARGE - 80);
  expect(veil(list.tree).rides?.current).toBe(LARGE - FIELD);
});

test("while search is active the veil goes back to the bar's reported height, and Android has none of it", () => {
  onPlatform("ios");
  const list = mount(ListScreen, props);
  list.flush();
  expect(veil(list.tree).rides).toBeDefined();
  (nodes(list.tree, "Stack.SearchBar")[0]!.props.onFocus as () => void)();
  list.flush();
  // No height is reported here, so there is nothing to place the report's veil by: the offset's is gone.
  expect(veil(list.tree).rides).toBeUndefined();
  onPlatform("android");
  env.native.motion.length = 0;
  const android = mount(ListScreen, props);
  android.flush();
  expect(veil(android.tree).rides).toBeUndefined();
  scrolled(android, -50);
  // Android's header follows its own scroll (the bar's tone, the collapsed title), never the offset a veil reads.
  expect(
    env.native.motion.filter((line: string) => line.startsWith("set")),
  ).toEqual([]);
  onPlatform("ios");
});
