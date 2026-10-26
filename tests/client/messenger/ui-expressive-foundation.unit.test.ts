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
import { SHAPE_OF } from "../../../packages/client/messenger/src/ui/theme/expressive";
import { SHAPE_PATHS } from "../../../packages/client/messenger/src/ui/identity/shape/shapeArt";

// The Material 3 Expressive foundation of the kit (DR-01, ui.md 1.10): the
// sizes Android draws icons at, and the shapes and logos.

const BrandArt = await load("identity/art/BrandArt.tsx", "BrandArt");
const ExpressiveShape = await load(
  "identity/shape/ExpressiveShape.tsx",
  "ExpressiveShape",
);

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
  const whatsapp = draw(BrandArt, { network: "whatsapp", size: 40 });
  const [bubble, glyph] = nodes(whatsapp, "Path");
  expect(bubble?.props).toMatchObject({ fill: "#25D366", stroke: "#25D366" });
  expect(glyph?.props.fill).toBe("#FFFFFF");
  expect(nodes(whatsapp, "View")[0]?.props.accessible).toBe(false);
  const instagram = draw(BrandArt, {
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
  const messenger = draw(BrandArt, {
    network: "facebook_messenger",
    size: 40,
  });
  expect(nodes(messenger, "Path")[0]?.props.fill).toBe("url(#brand)");
});
