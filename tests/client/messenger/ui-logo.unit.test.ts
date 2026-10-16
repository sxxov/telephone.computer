import { expect, test } from "bun:test";
import { draw, nodes, styleOf, load, type Node } from "./ui.support";

const Logo = await load("components/Logo.tsx", "Logo");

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
