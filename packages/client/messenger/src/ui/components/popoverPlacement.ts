/** A view's box in window coordinates, as `measureInWindow` reports it. */
export type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** Where a popover sits, and what its animation scales from. */
export type Placement = {
  /** Below the anchor, arrow pointing up; or above it, arrow pointing down. */
  side: "below" | "above";
  left: number;
  width: number;
  /** From the window's top (below) or bottom (above) to the popover's near edge. */
  edge: number;
  /** The anchor's centre from the popover's left edge: the arrow's centre and the scale origin. */
  anchorX: number;
  /** The arrow's centre, kept clear of the popover's rounded corners. */
  arrowX: number;
  /** The tallest the popover gets before its content scrolls. */
  maxHeight: number;
};

export type PlacementInput = {
  anchor: Rect;
  window: { width: number; height: number };
  insets: { top: number; bottom: number };
  /** The width it would like; narrower windows take it down to their own width. */
  width: number;
  /** The room kept between the popover and the window's edges. */
  margin: number;
  /** The room between the anchor and the popover's near edge. */
  gap: number;
  /** The arrow's height; zero draws none (Android). */
  arrowHeight: number;
  /** The arrow's width. */
  arrowWidth: number;
  /** The popover's corner radius, so the arrow never sits on a corner. */
  radius: number;
  /** Less room than this below the anchor puts the popover above it, if there is more room there. */
  minHeight: number;
};

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/**
 * Where a popover goes for an anchor. It opens below the anchor when there is
 * room for `minHeight` there, or more room than above; otherwise above. It is
 * kept inside the window's margins, and its arrow keeps pointing at the
 * anchor's centre however far the popover had to shift. Only the near edge is
 * placed, so the popover's own height is never needed.
 */
export function placePopover(input: r<PlacementInput>): Placement {
  const { anchor, window, insets, margin, gap } = input;
  const below = window.height - insets.bottom - (anchor.y + anchor.height);
  const above = anchor.y - insets.top;
  const room = (side: number): number =>
    Math.max(0, side - gap - margin - input.arrowHeight);
  const side =
    room(below) >= input.minHeight || below >= above ? "below" : "above";
  const width = Math.min(input.width, window.width - 2 * margin);
  const centre = anchor.x + anchor.width / 2;
  const left = clamp(centre - width / 2, margin, window.width - margin - width);
  const anchorX = centre - left;
  const reach = input.radius + input.arrowWidth / 2;
  return {
    side,
    left,
    width,
    edge:
      side === "below"
        ? anchor.y + anchor.height + gap
        : window.height - anchor.y + gap,
    anchorX,
    arrowX: clamp(anchorX, reach, width - reach),
    maxHeight: room(side === "below" ? below : above),
  };
}
