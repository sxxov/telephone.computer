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
    /** A number counting up to its value. */
    countUp: 1200,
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
