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
// screens (ui.md 1.10): a segment frame for any row of a grouped list, the
// one native fade, the menu button for content, and the symbols the screens
// folded into the icon table.

const ListSegment = await load("components/ListSegment.tsx", "ListSegment");
const FadeOut = await load("components/FadeOut.tsx", "FadeOut");
const SelectMenu = await load("components/SelectMenu.tsx", "SelectMenu");
const ListLookProvider = await load("theme/surface.tsx", "ListLookProvider");
const { ICONS } =
  await import("../../../packages/client/messenger/src/ui/icons");
const { BAR_SYMBOLS } =
  await import("../../../packages/client/messenger/src/ui/symbols");

const row = createElement("View", { testID: "row" });

function segment(first: boolean, last: boolean, bleed = false) {
  const tree = draw(ListSegment, {
    first,
    last,
    divider: "app",
    bleed,
    children: row,
  });
  return nodes(tree, "View")[0]!;
}

test("on Android a list segment is M3 Expressive's: raised on its page (§0 R-1), large outside the group, extra small between, 2 dp to the next, inside the margins unless it bleeds", () => {
  useThemeKind("android");
  const corners = (first: boolean, last: boolean) => {
    const style = styleOf(segment(first, last));
    return [style.borderTopLeftRadius, style.borderBottomRightRadius];
  };
  expect(corners(true, false)).toEqual([16, 4]);
  expect(corners(false, false)).toEqual([4, 4]);
  expect(corners(false, true)).toEqual([4, 16]);
  expect(corners(true, true)).toEqual([16, 16]);
  expect(styleOf(segment(true, false))).toMatchObject({
    marginHorizontal: 16,
    marginBottom: 2,
    backgroundColor: env.theme.color.surface.screen.raised,
    overflow: "hidden",
  });
  expect(styleOf(segment(false, true)).marginBottom).toBe(0);
  expect(styleOf(segment(true, true, true)).marginHorizontal).toBe(0);
  // Android sets segments apart by space: no hairline.
  expect(
    nodes(segment(true, false), "View").filter(
      (node) => styleOf(node).position === "absolute",
    ),
  ).toHaveLength(0);
});

test("on iOS a list segment is the inset grouped card, its rows divided by a hairline inset to the text", () => {
  useThemeKind("ios");
  const top = segment(true, false);
  expect(styleOf(top)).toMatchObject({
    marginHorizontal: 16,
    marginBottom: 0,
    borderTopLeftRadius: 18,
    borderBottomLeftRadius: 0,
    backgroundColor: env.theme.tokens.card,
  });
  const divider = nodes(top, "View").find(
    (node) => styleOf(node).position === "absolute",
  );
  expect(styleOf(divider!)).toMatchObject({ left: 74, bottom: 0 });
  expect(
    nodes(segment(false, true), "View").filter(
      (node) => styleOf(node).position === "absolute",
    ),
  ).toHaveLength(0);
});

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
  const colour = env.theme.tokens.bubbleIn;
  expect(stops).toEqual([
    [colour, 0],
    [colour, 1],
  ]);
});

test("a menu button in the content is bordered on iOS, glass in the control layer; Android's icon button is the same either way", () => {
  useThemeKind("ios");
  const props = {
    icon: "sort",
    label: "Sort results",
    options: [
      { key: "relevance", label: "Relevance" },
      { key: "newest", label: "Newest first" },
    ],
    selected: "relevance",
    onSelect: () => undefined,
  };
  const style = (extra: r<Record<string, unknown>>) =>
    modifierOf(
      nodes(draw(SelectMenu, { ...props, ...extra }), "SwiftMenu")[0]!,
      "buttonStyle",
    ).style;
  expect(style({})).toBe("glass");
  expect(style({ inContent: true })).toBe("bordered");
  expect(
    modifierOf(
      nodes(draw(SelectMenu, props), "SwiftMenu")[0]!,
      "accessibilityLabel",
    ).label,
  ).toBe("Sort results, Relevance");
});

test("Remember this's cloud and the chats glyph are in the icon table, and the cloud is drawn for the bar at start", () => {
  expect(ICONS.remember).toEqual({ ios: "cloud", android: "cloud" });
  expect(ICONS.chats).toEqual({
    ios: "bubble.left.and.bubble.right",
    android: "forum",
  });
  expect(BAR_SYMBOLS).toContain("remember");
});

test("an Android list segment takes its fill from the page under it: lighter segments in Google's Settings look; iOS keeps its cells", () => {
  const grouped = () =>
    nodes(
      draw(
        () =>
          createElement(ListLookProvider, {
            look: "grouped",
            children: createElement(ListSegment, {
              first: true,
              last: true,
              divider: "none",
              children: row,
            }),
          }) as never,
        {},
      ),
      "View",
    )[0]!;
  useThemeKind("android");
  expect(styleOf(grouped()).backgroundColor).toBe(env.theme.tokens.cardGrouped);
  expect(styleOf(segment(true, true)).backgroundColor).toBe(
    env.theme.tokens.card,
  );
  useThemeKind("ios");
  expect(styleOf(grouped()).backgroundColor).toBe(env.theme.tokens.card);
});
