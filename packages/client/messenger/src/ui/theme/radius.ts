/** The four corners of a rounded shape, as React Native names them. */
export type Corner = "topLeft" | "topRight" | "bottomRight" | "bottomLeft";
export type CornerRadii = Record<Corner, number>;

/** What a rounded shape needs as a React Native style. */
export type CornerStyle = {
  borderTopLeftRadius: number;
  borderTopRightRadius: number;
  borderBottomRightRadius: number;
  borderBottomLeftRadius: number;
};

/**
 * The radius of a shape inset into a rounded outer shape, at the corner they
 * share: outer minus inset, so both curves keep one centre (concentric).
 */
export function concentric(outer: number, inset: number): number {
  return Math.max(0, outer - inset);
}

/** Every corner the same, or the listed corners with the rest square. */
export function corners(radius: number | r<Partial<CornerRadii>>): CornerRadii {
  if (typeof radius === "number")
    return {
      topLeft: radius,
      topRight: radius,
      bottomRight: radius,
      bottomLeft: radius,
    };
  return {
    topLeft: radius.topLeft ?? 0,
    topRight: radius.topRight ?? 0,
    bottomRight: radius.bottomRight ?? 0,
    bottomLeft: radius.bottomLeft ?? 0,
  };
}

/**
 * The corners of an element inset into an outer shape. A corner the element
 * shares with the outer shape is concentric with it; the other corners take
 * `elsewhere` (6 to 8 points in the design), capped by the outer corner so an
 * inner corner is never rounder than the shape around it.
 */
export function innerCorners(
  outer: r<CornerRadii>,
  inset: number,
  shared: readonly Corner[],
  elsewhere: number,
): CornerRadii {
  const pick = (corner: Corner): number =>
    shared.includes(corner)
      ? concentric(outer[corner], inset)
      : Math.min(elsewhere, outer[corner]);
  return {
    topLeft: pick("topLeft"),
    topRight: pick("topRight"),
    bottomRight: pick("bottomRight"),
    bottomLeft: pick("bottomLeft"),
  };
}

export function cornerStyle(radii: r<CornerRadii>): CornerStyle {
  return {
    borderTopLeftRadius: radii.topLeft,
    borderTopRightRadius: radii.topRight,
    borderBottomRightRadius: radii.bottomRight,
    borderBottomLeftRadius: radii.bottomLeft,
  };
}
