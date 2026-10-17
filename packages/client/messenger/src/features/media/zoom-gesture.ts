import {
  AT_REST,
  TAP,
  closes,
  doubleTapped,
  dragged,
  isTap,
  pinched,
  spread,
  type Placement,
  type Size,
} from "./zoom";

/** One finger on the screen, as the touch events give it. */
type Touch = { pageX: number; pageY: number };
/** How far the touch has moved since it began, and how fast, as the gesture responder gives it. */
type Drag = { dx: number; dy: number; vy: number };

/** What the gesture needs of its surroundings. */
export type ZoomEnv = {
  /** The room the photo is shown in, as it is now. */
  size: () => Size;
  /** Closes the viewer. */
  close: () => void;
  /** Puts the photo at a placement: `follow` right away as a finger moves it, `settle` with a spring once it is let go. */
  show: (at: r<Placement>, how: "follow" | "settle") => void;
};

/** The touch handlers of the viewer's picture, one for each event of the gesture responder. */
export type ZoomGesture = {
  grant(startedAt: number): void;
  move(touches: readonly r<Touch>[], drag: r<Drag>): void;
  release(at: number, drag: r<Drag>): void;
  terminate(): void;
};

/**
 * The touches of Android's photo viewer, as one gesture: two fingers pinch the
 * photo, one finger moves a zoomed photo or, at rest, pulls it down to close,
 * and a double tap zooms in and back out. The numbers are `zoom.ts`'s; this
 * keeps what a touch began as, and tells `show` where the photo goes.
 */
export function zoomGesture(env: r<ZoomEnv>): ZoomGesture {
  let placed: Placement = AT_REST;
  // What the touch in progress began as.
  let from: Placement = AT_REST;
  let pinchBegan: number | null = null;
  let base = { dx: 0, dy: 0 };
  let startedAt = 0;
  let lastTapAt = -TAP.doubleMs;

  const pinch = (first: r<Touch>, second: r<Touch>) => {
    const now = spread(first, second);
    if (pinchBegan === null) {
      from = placed;
      pinchBegan = now;
    }
    placed = pinched(from, { began: pinchBegan, now }, env.size());
    env.show(placed, "follow");
  };

  const oneFinger = (drag: r<Drag>) => {
    if (pinchBegan !== null) {
      // A finger came up from a pinch: the other carries on from here.
      pinchBegan = null;
      from = placed;
      base = { dx: drag.dx, dy: drag.dy };
    }
    if (placed.scale > AT_REST.scale) {
      placed = dragged(
        from,
        { dx: drag.dx - base.dx, dy: drag.dy - base.dy },
        env.size(),
      );
      env.show(placed, "follow");
      return;
    }
    // At rest the photo follows the finger down, ready to close.
    env.show({ scale: 1, x: 0, y: Math.max(0, drag.dy) }, "follow");
  };

  return {
    grant: (at) => {
      from = placed;
      pinchBegan = null;
      base = { dx: 0, dy: 0 };
      startedAt = at;
    },
    move: (touches, drag) => {
      const [first, second] = touches;
      if (first !== undefined && second !== undefined) pinch(first, second);
      else oneFinger(drag);
    },
    release: (at, drag) => {
      if (isTap({ dx: drag.dx, dy: drag.dy, ms: at - startedAt })) {
        const double = at - lastTapAt < TAP.doubleMs;
        lastTapAt = double ? -TAP.doubleMs : at;
        if (double) placed = doubleTapped(placed);
      } else if (closes(placed, drag)) {
        env.close();
        return;
      }
      env.show(placed, "settle");
    },
    terminate: () => env.show(placed, "settle"),
  };
}
