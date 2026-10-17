// The photo viewer's zoom (NU-08), as numbers: where the picture is after a
// pinch, a drag or a double tap, and when a drag closes the viewer. iOS zooms
// with the system's own scroll view; Android's React Native has none, so its
// viewer drives the picture's transform from touches with these functions.

/** How far a photo zooms, as a multiple of the size that fits the screen, and where a double tap goes. */
export const ZOOM = { min: 1, max: 4, doubleTap: 2 } as const;
/** A drag down past this many points, or this fast (points per millisecond), closes the viewer. */
const CLOSE = { distance: 120, speed: 1.2 } as const;
/** iOS's scroll view overscrolls as it is pulled; a pull this far past the top (and let go) closes the viewer. */
const PULL_CLOSES = 80;
/** A touch that moves less than this, and ends within `TAP_MS`, is a tap; two within `DOUBLE_TAP_MS` are a double tap. */
export const TAP = { slop: 10, ms: 250, doubleMs: 300 } as const;

/** The picture's place: its scale, and how far it is moved from the centre of the screen. */
export type Placement = { scale: number; x: number; y: number };
/** The room the picture is shown in. */
export type Size = { width: number; height: number };

export const AT_REST: Placement = { scale: 1, x: 0, y: 0 };

const clamp = (value: number, least: number, most: number): number =>
  Math.min(most, Math.max(least, value));

/** How far the picture may sit from the centre: half of what it overflows the room at this scale. */
function reach(scale: number, room: number): number {
  return ((scale - 1) * room) / 2;
}

/** A placement kept inside its limits: no more zoom than allowed, and no edge pulled past the screen's. */
function kept(placement: r<Placement>, size: r<Size>): Placement {
  const scale = clamp(placement.scale, ZOOM.min, ZOOM.max);
  const sideways = reach(scale, size.width);
  const upDown = reach(scale, size.height);
  return {
    scale,
    x: clamp(placement.x, -sideways, sideways),
    y: clamp(placement.y, -upDown, upDown),
  };
}

/** The distance between two touches. */
export function spread(
  a: r<{ pageX: number; pageY: number }>,
  b: r<{ pageX: number; pageY: number }>,
): number {
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
}

/** A zoomed picture moved by a drag from where it was when the drag began. */
export function dragged(
  from: r<Placement>,
  drag: r<{ dx: number; dy: number }>,
  size: r<Size>,
): Placement {
  if (from.scale <= ZOOM.min) return AT_REST;
  return kept({ ...from, x: from.x + drag.dx, y: from.y + drag.dy }, size);
}

/** The picture after two touches spread to `now` from `began` apart, from where it was. */
export function pinched(
  from: r<Placement>,
  spreads: r<{ began: number; now: number }>,
  size: r<Size>,
): Placement {
  if (spreads.began <= 0) return from;
  return kept(
    { ...from, scale: (from.scale * spreads.now) / spreads.began },
    size,
  );
}

/** A double tap zooms in to `ZOOM.doubleTap`, or back out when already zoomed. */
export function doubleTapped(from: r<Placement>): Placement {
  return from.scale > ZOOM.min
    ? AT_REST
    : { scale: ZOOM.doubleTap, x: 0, y: 0 };
}

/** Whether a drag that has ended closes the viewer: only a picture at rest closes, by a pull down. */
export function closes(
  from: r<Placement>,
  drag: r<{ dy: number; vy: number }>,
): boolean {
  return (
    from.scale <= ZOOM.min &&
    (drag.dy > CLOSE.distance || (drag.dy > 0 && drag.vy > CLOSE.speed))
  );
}

/** Whether a finished touch was a tap: it hardly moved, and it was short. */
export function isTap(
  touch: r<{ dx: number; dy: number; ms: number }>,
): boolean {
  return (
    Math.abs(touch.dx) < TAP.slop &&
    Math.abs(touch.dy) < TAP.slop &&
    touch.ms < TAP.ms
  );
}

/** Whether a pull down on iOS's scroll view, which is overscroll past the top, closes the viewer: at rest, and far enough. */
export function pullCloses(
  scroll: r<{ offsetY: number; zoomScale: number }>,
): boolean {
  return scroll.zoomScale <= ZOOM.min && -scroll.offsetY > PULL_CLOSES;
}
