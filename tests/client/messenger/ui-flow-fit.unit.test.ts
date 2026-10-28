import { expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createElement,
  env,
  mount,
  nodes,
  styleOf,
  useThemeKind,
  type Component,
  type Node,
} from "./ui.support";
import { kitModule } from "./ui-kit.support";

// A flow page that would run under its action area draws its picture smaller
// first, and scrolls only when even that is not enough (AD3-5); the blocks
// start under the bar by its own height, never by the system's inset
// adjustment (AD0-81, AD1-17).

const screens = await kitModule("screens/index.ts");
const FlowPage = screens.FlowPage as Component;

// The native stack's header height as the kit's list support stands it in: a test sets the value a page reads.
const { HeaderHeightContext } = (await import(
  realpathSync(
    Bun.resolveSync(
      "expo-router/react-navigation",
      fileURLToPath(
        new URL(
          "../../../packages/client/messenger/src/ui/primitives/Icon.tsx",
          import.meta.url,
        ),
      ),
    ),
  )
)) as { HeaderHeightContext: { _currentValue: number | undefined } };

const noop = () => undefined;

const PAGE = {
  title: "You're All Set",
  subtitle: "Your chats are in one place.",
  illustration: createElement("View", { testID: "art" }),
  action: { primary: { label: "Open my chats", onPress: noop } },
};

/** The picture's own box, which reports its height, and the box round it, which takes the height the picture is given. */
function pictureOf(page: ReturnType<typeof mount>): { inner: Node; box: Node } {
  const box = nodes(page.tree, "View").find(
    (node: r<Node>) => node.props.accessibilityElementsHidden === true,
  )!;
  const inner = nodes(box, "View").find(
    (node: r<Node>) => node.props.onLayout !== undefined,
  )!;
  return { inner, box };
}

/**
 * Lays the page out as the device does: the scroll view's height, the picture's own, and the blocks' height, which
 * is `blocks` with the picture whole less whatever the picture has given up, measured again until it is steady.
 */
function lay(
  page: ReturnType<typeof mount>,
  heights: r<{ viewport: number; blocks: number; picture: number }>,
) {
  const event = (height: number) => ({ nativeEvent: { layout: { height } } });
  const scroll = nodes(page.tree, "ScrollView")[0]!;
  (scroll.props.onLayout as (event: unknown) => void)(event(heights.viewport));
  for (let round = 0; round < 8; round++) {
    const given =
      heights.picture -
      Number(styleOf(pictureOf(page).box).height ?? heights.picture);
    const [blocks] = nodes(scroll, "View").filter(
      (node: r<Node>) => node.props.onLayout !== undefined,
    );
    (blocks!.props.onLayout as (event: unknown) => void)(
      event(heights.blocks - given),
    );
    (pictureOf(page).inner.props.onLayout as (event: unknown) => void)(
      event(heights.picture),
    );
    page.flush();
  }
}

test("a page taller than the room above its action area draws the picture smaller by the overflow, to its smallest, and grows it back when there is room", () => {
  useThemeKind("android");
  env.system.os = "android";
  const page = mount(FlowPage, PAGE);
  page.flush();
  // The viewport less the area's end room (the page's `section` and the home bar) is the room; the blocks run 90 over it.
  const room = (viewport: number) => {
    const scroll = nodes(page.tree, "ScrollView")[0]!;
    const style = (scroll.props.contentContainerStyle ?? {}) as {
      paddingTop?: number;
      paddingBottom?: number;
    };
    return viewport - (style.paddingTop ?? 0) - (style.paddingBottom ?? 0);
  };
  lay(page, { viewport: 800, blocks: room(800) + 90, picture: 280 });
  const shrunk = pictureOf(page);
  expect(styleOf(shrunk.box).height).toBeCloseTo(190, 0);
  expect(styleOf(shrunk.box).overflow).toBe("hidden");
  // The picture itself keeps its own layout and is scaled from its top and leading edge, so what it draws at its edge stays on the page's margin (AD4-13).
  expect(styleOf(shrunk.inner).transformOrigin).toBe("top left");
  // When even the smallest picture does not fit, it stops there and the page scrolls.
  lay(page, { viewport: 800, blocks: room(800) + 400, picture: 280 });
  expect(styleOf(pictureOf(page).box).height).toBeCloseTo(280 * 0.55, 0);
  // With room again the picture is whole.
  lay(page, { viewport: 800, blocks: room(800) - 100, picture: 280 });
  expect(pictureOf(page).box.props.style).toBeUndefined();
});

test("a plain flow page leaves its top to the bar's own height, not to the system's inset adjustment, and ends clear of the area and its fade, on both platforms", () => {
  for (const kind of ["android", "ios"] as const) {
    useThemeKind(kind);
    env.system.os = kind;
    const page = mount(FlowPage, PAGE);
    page.flush();
    const [scroll] = nodes(page.tree, "ScrollView");
    expect(scroll?.props.contentInsetAdjustmentBehavior).toBe("never");
    // iOS: until the bar has reported its height the room is the declared header's (the status bar, the bar row and a
    // large title of 62 pt at the default text size), so the body opens where it settles (UL-69); Android's has none.
    expect(scroll?.props.contentContainerStyle).toMatchObject({
      paddingTop: kind === "ios" ? env.insets.top + 44 + 62 : 0,
      paddingBottom: expect.any(Number),
    });
    // The area reports its height with its fade; the page's end leaves exactly that, with no gap of its own.
    // Android's area floats itself; iOS's is inside the keyboard's sticky view that floats it: both lay out their buttons with a gap.
    const area = nodes(page.tree, "View").find(
      (node: r<Node>) =>
        node.props.onLayout !== undefined && styleOf(node).gap !== undefined,
    )!;
    (area.props.onLayout as (event: unknown) => void)({
      nativeEvent: { layout: { height: 100 } },
    });
    page.flush();
    const end = (nodes(page.tree, "ScrollView")[0]?.props
      .contentContainerStyle ?? {}) as { paddingBottom: number };
    expect(end.paddingBottom).toBeGreaterThanOrEqual(
      100 + env.theme.spacing[6],
    );
  }
  env.system.os = "ios";
});

test("the room under the bar is the bar's height now until the page has scrolled, and a report that is not the bar's own never reaches it: a bar measured 106 pt too tall (with Search's room) or too short (before its large title) leaves no hole and no overlap, and the tallest is kept once the large title can collapse (UL-61, UL-69)", () => {
  useThemeKind("ios");
  env.system.os = "ios";
  const room = (page: ReturnType<typeof mount>) =>
    (
      nodes(page.tree, "ScrollView")[0]?.props.contentContainerStyle as {
        paddingTop: number;
      }
    ).paddingTop;
  const was = HeaderHeightContext._currentValue;
  // The declared header (the test window's 54 pt status bar, the 44 pt bar row and a 62 pt large title) is 160.
  // A page opened by link over Search: its bar is first reported 266 tall (Search's room counted), then 168.
  HeaderHeightContext._currentValue = 266;
  const page = mount(FlowPage, PAGE);
  page.flush();
  expect(room(page)).toBe(160);
  // A report just before the bar's large title is counted is short: also not the bar's.
  HeaderHeightContext._currentValue = 92;
  page.update(PAGE);
  page.flush();
  expect(room(page)).toBe(160);
  // The bar's own report, within a few points of the declared header, is the room.
  HeaderHeightContext._currentValue = 168;
  page.update(PAGE);
  page.flush();
  expect(room(page)).toBe(168);
  // The page scrolls and its large title collapses: the room keeps the tallest, so the content never moves.
  const [scroll] = nodes(page.tree, "ScrollView");
  (scroll?.props.onScroll as (event: unknown) => void)({
    nativeEvent: { contentOffset: { y: 30 } },
  });
  HeaderHeightContext._currentValue = 100;
  page.update(PAGE);
  page.flush();
  expect(room(page)).toBe(168);
  HeaderHeightContext._currentValue = was;
});
