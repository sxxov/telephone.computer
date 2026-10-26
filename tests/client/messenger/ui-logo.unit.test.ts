import { expect, test } from "bun:test";
import {
  draw,
  nodes,
  styleOf,
  load,
  useThemeKind,
  type Node,
} from "./ui.support";
import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";

const Logo = await load("screens/brand/Logo.tsx", "Logo");

/** The element that carries the accessibility label, the Svg inside it, and what it draws. */
function parts(tree: unknown) {
  const [wrapper] = nodes(tree, "View");
  const [svg] = nodes(tree, "Svg");
  return {
    wrapper: wrapper as Node,
    svg: svg as Node,
    paths: nodes(tree, "Path"),
    gradients: nodes(tree, "LinearGradient"),
  };
}

test("the logo is one image named telephone.computer, in either variant", () => {
  useThemeKind("ios");
  for (const variant of ["mark", "lockup"]) {
    const { wrapper, svg } = parts(draw(Logo, { variant }));
    expect(wrapper.props).toMatchObject({
      accessible: true,
      accessibilityRole: "image",
      accessibilityLabel: "telephone.computer",
    });
    // The drawing inside adds no second name for a screen reader.
    expect(svg.props).toMatchObject({
      accessible: false,
      accessibilityElementsHidden: true,
      importantForAccessibility: "no-hide-descendants",
    });
  }
});

test("the mark is the owner's two capsules, each a gradient body under a black one", () => {
  const { svg, paths, gradients } = parts(draw(Logo, { variant: "mark" }));
  expect(svg.props.viewBox).toBe("0 0 31 58");
  expect(paths).toHaveLength(4);
  expect(paths.map((path) => path.props.fill)).toEqual([
    "url(#paint0_linear_1_11)",
    "black",
    "url(#paint1_linear_1_11)",
    "black",
  ]);
  expect(gradients.map((gradient) => gradient.props.id)).toEqual([
    "paint0_linear_1_11",
    "paint1_linear_1_11",
  ]);
  for (const gradient of gradients)
    expect(gradient.props.gradientUnits).toBe("userSpaceOnUse");
  const stops = nodes(gradients, "Stop").map((stop) => [
    stop.props.offset,
    stop.props.stopColor,
  ]);
  expect(stops).toEqual([
    ["0.701923", "#444444"],
    ["1", "#AAAAAA"],
    ["0.701923", "#444444"],
    ["1", "#AAAAAA"],
  ]);
  // The hairline outline of the artwork is kept.
  expect(paths[0]?.props).toMatchObject({
    stroke: "black",
    strokeWidth: "0.0548077",
  });
});

test("the lockup adds the wordmark, a single filled path, under the same mark", () => {
  const mark = parts(draw(Logo, { variant: "mark" }));
  const lockup = parts(draw(Logo, { variant: "lockup" }));
  expect(lockup.svg.props.viewBox).toBe("0 0 266 152");
  expect(lockup.paths).toHaveLength(5);
  // The lockup's own gradient ids differ; the colours are the mark's.
  expect(lockup.paths.slice(0, 4).map((path) => path.props.fill)).toEqual([
    "url(#paint0_linear_13_42)",
    "black",
    "url(#paint1_linear_13_42)",
    "black",
  ]);
  expect(
    nodes(lockup.gradients, "Stop").map((stop) => stop.props.stopColor),
  ).toEqual(nodes(mark.gradients, "Stop").map((stop) => stop.props.stopColor));
  const wordmark = lockup.paths[4];
  expect(wordmark?.props.fill).toBe("black");
  expect(String(wordmark?.props.d).length).toBeGreaterThan(100_000);
  expect(wordmark?.props.stroke).toBeUndefined();
});

test("the logo is its natural size by default, and a size scales it by height, keeping the artwork's ratio", () => {
  const natural = (variant: string) =>
    styleOf(parts(draw(Logo, { variant })).wrapper);
  expect(natural("mark")).toMatchObject({ width: 31, height: 58 });
  expect(natural("lockup")).toMatchObject({ width: 266, height: 152 });
  const mark = parts(draw(Logo, { variant: "mark", size: 116 }));
  expect(styleOf(mark.wrapper)).toMatchObject({ width: 62, height: 116 });
  expect(mark.svg.props).toMatchObject({ width: 62, height: 116 });
  expect(mark.svg.props.viewBox).toBe("0 0 31 58");
  const lockup = parts(draw(Logo, { variant: "lockup", size: 76 }));
  expect(styleOf(lockup.wrapper)).toMatchObject({ width: 133, height: 76 });
});

test("a screen places the logo with layout, and the layout does not change its size", () => {
  const { wrapper } = parts(
    draw(Logo, {
      variant: "mark",
      size: 100,
      layout: { alignSelf: "center", marginBottom: 24 },
    }),
  );
  expect(styleOf(wrapper)).toMatchObject({
    alignSelf: "center",
    marginBottom: 24,
    height: 100,
  });
});

/** WCAG contrast of two `#RRGGBB` colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const channels = [1, 3, 5].map((at) => {
      const unit = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
      return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    });
    return (
      0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
    );
  };
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

test("on a dark page the logo takes light colours: the blacks light grey, the fade light to mid grey, the gradients and outlines kept", () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(`${kind}-dark`);
    for (const variant of ["mark", "lockup"] as const) {
      const { paths, gradients } = parts(draw(Logo, { variant }));
      // No black is left: a solid path is the dark app icon's light grey, a gradient stays a gradient.
      for (const path of paths)
        expect(path.props.fill).toMatch(
          /^(#E5E5EA|url\(#paint\d_linear_\d+_\d+\))$/u,
        );
      expect(
        paths.filter((path) => path.props.fill === "#E5E5EA"),
      ).not.toHaveLength(0);
      expect(
        paths
          .map((path) => path.props.stroke)
          .filter((stroke) => stroke !== undefined),
      ).toEqual(paths.slice(0, 4).map(() => "#E5E5EA"));
      expect(gradients.map((gradient) => gradient.props.gradientUnits)).toEqual(
        ["userSpaceOnUse", "userSpaceOnUse"],
      );
      expect(
        nodes(gradients, "Stop").map((stop) => [
          stop.props.offset,
          stop.props.stopColor,
        ]),
      ).toEqual([
        ["0.701923", "#BBBBBB"],
        ["1", "#777777"],
        ["0.701923", "#BBBBBB"],
        ["1", "#777777"],
      ]);
    }
  }
  // The same shapes in light are untouched.
  useThemeKind("ios");
  expect(parts(draw(Logo, { variant: "mark" })).paths[1]?.props.fill).toBe(
    "black",
  );
});

test("every colour the dark logo draws keeps 3:1 on the dark pages, and the light logo's does not", () => {
  const colours = ["#E5E5EA", "#BBBBBB", "#777777"];
  const pages = [
    COLOR_ROLES.surface.screen.base.ios.dark,
    COLOR_ROLES.surface.plain.ios.dark,
    COLOR_ROLES.surface.screen.base.android.dark,
  ];
  for (const colour of colours)
    for (const page of pages)
      expect(contrast(colour, page)).toBeGreaterThanOrEqual(3);
  // The light logo's black on a dark page is the problem the variant solves.
  for (const page of pages) expect(contrast("#000000", page)).toBeLessThan(3);
});
