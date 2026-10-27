/**
 * A circle cut out of an avatar's face, in points from the face's top left
 * corner: where a corner mark sits, with the gap round it. The face is drawn
 * without it (a mask, never a ring in the colour behind), so what lies behind
 * the avatar shows through in every state: a card, a pressed row, a selected one.
 */
export type Cut = { x: number; y: number; r: number };

/** The corner of a face a mark sits at, as `CornerMark` places it. */
type Corner = {
  /** The face's size. */
  size: number;
  /** The mark's size, the gap round it included: its circle is what is cut out. */
  mark: number;
  /** How far the mark's box is from the face's right and bottom (top) edges. */
  offset: number;
};

/** The circle a mark at the bottom corner cuts out of the face. */
export function bottomCut(corner: r<Corner>): Cut {
  const r = corner.mark / 2;
  const centre = corner.size - corner.offset - r;
  return { x: centre, y: centre, r };
}

/** The circle a mark at the top corner cuts out of the face. */
export function topCut(corner: r<Corner>): Cut {
  const r = corner.mark / 2;
  return {
    x: corner.size - corner.offset - r,
    y: corner.offset + r,
    r,
  };
}
