import { expect, test } from "bun:test";
import {
  draw,
  env,
  everyNode,
  load,
  nodes,
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";
import { spForDp } from "../../../packages/client/messenger/src/ui/theme/fontScale";
import {
  LIST,
  SHAPE_OF,
  segmentCorners,
} from "../../../packages/client/messenger/src/ui/theme/expressive";
import { SHAPE_PATHS } from "../../../packages/client/messenger/src/ui/components/shapeArt";
import { ANDROID_TYPE } from "../../../packages/client/messenger/src/ui/theme/scale";

// The Material 3 Expressive foundation of the kit (DR-01, ui.md 1.10): the
// sizes Android draws icons at, the shapes and logos, and the list group.

const Avatar = await load("components/Avatar.tsx", "Avatar");
const BrandLogo = await load("components/BrandLogo.tsx", "BrandLogo");
const ExpressiveShape = await load(
  "components/ExpressiveShape.tsx",
  "ExpressiveShape",
);
const IconTile = await load("components/IconTile.tsx", "IconTile");
const NetworkBadge = await load("components/NetworkBadge.tsx", "NetworkBadge");
const PlainRow = await load("components/PlainRow.tsx", "PlainRow");
const SectionHeader = await load(
  "components/SectionHeader.tsx",
  "SectionHeader",
);

const noop = () => undefined;
const paths = (tree: unknown) =>
  nodes(tree, "Path").map((node: r<Node>) => node.props.d);

test("an Android glyph is asked for the sp that the system's non-linear curve draws at its dp size", () => {
  // Below 1.03 the system scales linearly.
  expect(spForDp(24, 1)).toBe(24);
  expect(spForDp(22, 0.85)).toBeCloseTo(22 / 0.85);
  // On a table's own points: 150% draws 14 sp at 22 dp, 200% draws 12 sp at 24 dp.
  expect(spForDp(22, 1.5)).toBeCloseTo(14);
  expect(spForDp(24, 2)).toBeCloseTo(12);
  expect(spForDp(16, 2)).toBeCloseTo(8);
  // Between tables the curve is blended: 140% lies between 130% and 150%.
  const between = spForDp(20, 1.4);
  expect(between).toBeLessThan(spForDp(20, 1.3));
  expect(between).toBeGreaterThan(spForDp(20, 1.5));
  // Under the table's first size it scales from zero.
  expect(spForDp(8, 2)).toBeCloseTo(4);
});

test("a list group's segments are 2 dp apart, with large corners outside the group and extra small ones between", () => {
  expect(LIST).toMatchObject({ gap: 2, outer: 16, inner: 4 });
  expect(segmentCorners({ index: 0, count: 1 })).toEqual({
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
  });
  expect(segmentCorners({ index: 0, count: 3 })).toMatchObject({
    borderTopLeftRadius: 16,
    borderBottomLeftRadius: 4,
  });
  expect(segmentCorners({ index: 1, count: 3 })).toMatchObject({
    borderTopLeftRadius: 4,
    borderBottomRightRadius: 4,
  });
  expect(segmentCorners({ index: 2, count: 3 })).toMatchObject({
    borderTopRightRadius: 4,
    borderBottomRightRadius: 16,
  });
});

test("an expressive shape draws Material's geometry, chosen by name or by role, with its content centred", () => {
  useThemeKind("android");
  const byRole = draw(ExpressiveShape, {
    shape: { role: "space" },
    size: 56,
    fill: "#E5E5E5",
    children: "x",
  });
  expect(paths(byRole)).toEqual([SHAPE_PATHS[SHAPE_OF.space]]);
  const [frame] = nodes(byRole, "View");
  expect(styleOf(frame!)).toMatchObject({
    width: 56,
    height: 56,
    alignItems: "center",
    justifyContent: "center",
  });
  expect(SHAPE_OF).toMatchObject({ person: "circle", group: "cookie4Sided" });
  for (const path of Object.values(SHAPE_PATHS))
    expect(path).toMatch(/^M[\d. ]+C.*Z$/);
});

test("the linked apps draw their real logos in their own colours, named only when nothing else names the app", () => {
  useThemeKind("android");
  const whatsapp = draw(BrandLogo, { network: "whatsapp", size: 40 });
  const [bubble, glyph] = nodes(whatsapp, "Path");
  expect(bubble?.props).toMatchObject({ fill: "#25D366", stroke: "#25D366" });
  expect(glyph?.props.fill).toBe("#FFFFFF");
  expect(nodes(whatsapp, "View")[0]?.props.accessible).toBe(false);
  const instagram = draw(BrandLogo, {
    network: "instagram",
    size: 40,
    label: true,
  });
  expect(nodes(instagram, "Rect")).toHaveLength(1);
  expect(nodes(instagram, "RadialGradient")).toHaveLength(1);
  expect(nodes(instagram, "Path")[0]?.props.fillRule).toBe("evenodd");
  expect(nodes(instagram, "View")[0]?.props).toMatchObject({
    accessible: true,
    accessibilityLabel: "Instagram",
  });
  const messenger = draw(BrandLogo, {
    network: "facebook_messenger",
    size: 40,
  });
  expect(nodes(messenger, "Path")[0]?.props.fill).toBe("url(#brand)");
  // The avatar's badge is the logo in a ring of the colour behind it.
  const badge = draw(NetworkBadge, { network: "instagram", ring: "card" });
  expect(styleOf(nodes(badge, "View")[0]!)).toMatchObject({
    width: 16,
    backgroundColor: env.theme.tokens.card,
  });
  expect(nodes(badge, "Rect")).toHaveLength(1);
  expect(symbols(badge, "instagram")).toHaveLength(0);
});

test("an avatar centres a drawn photo instead of stacking it under the initials, and takes an expressive shape on Android only", () => {
  useThemeKind("android");
  const photo = draw(Avatar, {
    name: "Test Person",
    size: 56,
    photo: { type: "Glyph", props: {} },
  });
  expect(text(photo)).not.toContain("TP");
  // The innermost view around the photo: the last in document order.
  const holder = everyNode(photo)
    .filter(
      (node: r<Node>) =>
        node.type === "View" && nodes(node.props.children, "Glyph").length > 0,
    )
    .at(-1);
  expect(styleOf(holder!)).toMatchObject({
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
  });
  const group = draw(Avatar, {
    name: "Badminton Club",
    size: 56,
    shape: { role: "group" },
  });
  expect(paths(group)).toEqual([SHAPE_PATHS.cookie4Sided]);
  expect(text(group)).toContain("BC");
  useThemeKind("ios-glass");
  expect(
    paths(draw(Avatar, { name: "Badminton Club", size: 56, shape: "sunny" })),
  ).toEqual([]);
});

test("an Android icon tile is M3's 40 dp container with a 24 dp glyph, or an expressive shape", () => {
  useThemeKind("android");
  const tile = draw(IconTile, { icon: "exit", tone: "destructive" });
  expect(styleOf(nodes(tile, "View")[0]!)).toMatchObject({
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  });
  expect(symbols(tile, "exit")[0]?.props.size).toBe(24);
  const hero = draw(IconTile, {
    icon: "memory",
    size: 56,
    shape: { role: "hero" },
  });
  expect(paths(hero)).toEqual([SHAPE_PATHS.cookie12Sided]);
});

test("an Android row is a segment of its group when it is given its place, at M3's height for its lines", () => {
  useThemeKind("android");
  const row = draw(PlainRow, {
    title: "Mum",
    prominent: true,
    segment: { index: 0, count: 2 },
    onPress: noop,
  });
  const [frame] = nodes(row, "View");
  expect(styleOf(frame!)).toMatchObject({
    marginHorizontal: 16,
    backgroundColor: env.theme.tokens.card,
    overflow: "hidden",
    borderTopLeftRadius: 16,
    borderBottomLeftRadius: 4,
  });
  const [press] = nodes(row, "Pressable");
  // One line: 56 dp, not a chat row's height, whatever leads it.
  expect(styleOf(press!).minHeight).toBe(56);
  const two = draw(PlainRow, {
    title: "Mum",
    subtitle: "WhatsApp",
    onPress: noop,
  });
  expect(styleOf(nodes(two, "Pressable")[0]!).minHeight).toBe(72);
  useThemeKind("ios-glass");
  const ios = draw(PlainRow, {
    title: "Mum",
    segment: { index: 0, count: 2 },
    onPress: noop,
  });
  expect(nodes(ios, "Pressable")).toHaveLength(1);
  expect(styleOf(nodes(ios, "Pressable")[0]!).marginHorizontal).toBeUndefined();
});

test("an Android section header is M3's titleSmall in onSurfaceVariant, lined up with its group's text", () => {
  useThemeKind("android");
  const header = draw(SectionHeader, { title: "Chat apps" });
  expect(styleOf(nodes(header, "View")[0]!)).toMatchObject({
    marginTop: 24,
    marginBottom: 8,
    paddingHorizontal: 16,
  });
  const [title] = nodes(header, "Text");
  expect(styleOf(title!)).toMatchObject({
    fontSize: 14,
    fontWeight: "600",
    color: env.theme.tokens.mutedForeground,
  });
  // A header keeps growing with the font size, past the cap of the compact roles.
  expect(title?.props.maxFontSizeMultiplier).toBe(
    ANDROID_TYPE.callout.maxFontSizeMultiplier,
  );
  expect(ANDROID_TYPE.tab).toMatchObject({ fontSize: 14, lineHeight: 20 });
  expect(ANDROID_TYPE.display).toMatchObject({ fontSize: 36, lineHeight: 44 });
});
