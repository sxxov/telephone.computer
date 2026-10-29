/**
 * Motion roles (ui-library.md §5.5). The system animates its own controls on
 * both platforms; the views the kit animates itself use these, on both
 * platforms, and Reduce Motion swaps them for a fade (`duration.fade`).
 * Budgets and timeouts are not motion and live with their code.
 */

/**
 * A spring, as Compose's `spring(dampingRatio, stiffness)` takes it.
 * Reanimated's `withSpring` takes the same two numbers.
 */
export type Spring = { dampingRatio: number; stiffness: number };

export const MOTION_ROLES = {
  /**
   * The M3 Expressive motion scheme (`ExpressiveMotionTokens`): spatial
   * springs move position and size, with a little bounce; effects springs
   * fade colour and opacity, with none.
   */
  spatial: {
    fast: { dampingRatio: 0.6, stiffness: 800 },
    default: { dampingRatio: 0.8, stiffness: 380 },
    slow: { dampingRatio: 0.8, stiffness: 200 },
    /**
     * A list that rises with a new row (a send, C150): critically damped and slower than `default`, so the rows move no more than
     * a third of the new row's height in any 100 ms (a sampled recording at 10 fps sees no jump), and it never overshoots.
     */
    glide: { dampingRatio: 1, stiffness: 150 },
  },
  effects: {
    fast: { dampingRatio: 1, stiffness: 3800 },
    default: { dampingRatio: 1, stiffness: 1600 },
    slow: { dampingRatio: 1, stiffness: 800 },
  },
  /** Timed animations, in milliseconds. */
  duration: {
    /** A view sliding a short way, as a page settles under a finger. */
    slide: 160,
    /** The fade that stands in for movement under Reduce Motion. */
    fade: 200,
    /** A row or section inserting in view grows on one spring this long at most (`insertMotion`), its content fading in. */
    insert: 300,
    /** An arriving iOS row draws no content for this long, the first third of the insert spring, while the rows below clear its place (`EnteringRow`). */
    insertShow: 100,
    /** The latest an arriving iOS row shows its content when its appearance is never reported (`EnteringRow`). */
    insertGuard: 400,
    /** An Android row that closes (a placeholder that will not become a row) stays composed this long: the insert spring and two frames. */
    closeKept: 340,
    /**
     * An Android row that closes is taken out of its exit this long after it starts, when it is a few pixels tall: the
     * platform's shrink leaves it as a loose 2 px line with square ends under the card for a frame (UL-72-BAR-1 New 1).
     */
    closeSliver: 170,
    /** A number counting up to its value. */
    countUp: 1200,
  },
  /**
   * What stands for content that is still arriving (OWN-6, C145): one shimmer per
   * screen, sweeping every skeleton at once; the cross-fade in place that
   * replaces a skeleton with its content; the loader for a region whose shape is
   * unknown. The system's own transitions stay the system's.
   */
  loading: {
    shimmer: {
      /** The band travels leading to trailing across the region in `sweep`, then rests `rest`, then again. */
      sweep: 1200,
      rest: 400,
      /** The band's width as a share of the region's width. */
      band: 0.4,
    },
    /**
     * Reduce Motion: the band does not travel; every placeholder breathes between
     * `low` and full opacity, one breath (there and back) in `period`.
     */
    breath: { low: 0.7, period: 1600 },
    /** A skeleton's content replaces it by a cross-fade of this length, in place: no move, size or scale. */
    reveal: 200,
    /**
     * Native rows that mount as their skeleton gives way (a form's rows are drawn by SwiftUI or Compose, a frame or two after
     * React hands them over, an Android row's glyphs a frame after its words): the skeleton stays whole over them this long
     * before the cross-fade starts, so none of that is seen.
     */
    settle: 120,
    /** How long the ink of a slot whose words arrived stays mounted: the cross-fade (`reveal`) and a margin (`settle`), then it is taken away. */
    inkGone: 320,
    /**
     * How long after a view is created a native-driven animation on it may start, in milliseconds: two frames. An animation
     * started in the commit that creates its view runs on a view that is not on screen yet and ends at once.
     */
    nativeStart: 34,
    /**
     * A loader appears only once the wait has lasted `showAfter`, so a quick
     * answer never flashes one, and once shown stays at least `minShown`.
     */
    loader: { showAfter: 300, minShown: 500 },
  },
} as const;

/**
 * A spring as React Native's `Animated.spring` takes it: its stiffness and its
 * damping for a mass of 1 (damping = 2 x ratio x sqrt(stiffness)).
 */
export function physics(spring: r<Spring>): {
  stiffness: number;
  damping: number;
  mass: number;
} {
  return {
    stiffness: spring.stiffness,
    damping: 2 * spring.dampingRatio * Math.sqrt(spring.stiffness),
    mass: 1,
  };
}

/** A duration in milliseconds as SwiftUI's animations take it, in seconds. */
export function seconds(milliseconds: number): number {
  return milliseconds / 1000;
}
