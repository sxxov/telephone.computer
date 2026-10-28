import { env } from "./ui.support";

// React Native's `Animated` and `Easing`, as the rig stands them in (`ui.support`): every value set and animation
// started is recorded in `env.native.motion`, and an animation ends at once.

/** A value an animation moves: setting it is recorded in `env.native.motion` as "set -120". */
class MotionValue {
  value: number;
  constructor(initial: number) {
    this.value = initial;
  }
  setValue(next: number) {
    this.value = next;
    env.native.motion.push(`set ${String(Math.round(next * 100) / 100)}`);
  }
  /** Stops what moves the value: the rig's animations end at once, so there is nothing running to stop. */
  stopAnimation() {}
  /** A value read through a mapping: the mapping, and what it gives for the value now (clamped, linear between the stops). */
  interpolate(config: r<{ inputRange: number[]; outputRange: number[] }>) {
    const at = (value: number): number => {
      const [x0 = 0, x1 = 0] = config.inputRange;
      const [y0 = 0, y1 = 0] = config.outputRange;
      if (x1 === x0) return y0;
      const t = Math.min(1, Math.max(0, (value - x0) / (x1 - x0)));
      return y0 + t * (y1 - y0);
    };
    return { interpolation: config, current: at(this.value) };
  }
}

type MotionConfig = r<{ toValue: number; useNativeDriver: boolean }>;

/** An animation of one kind: starting it is recorded, as "timing -390 native" or "spring 0 native", and it ends at once (`env.native.finishes` false ends it unfinished, as a new touch would). */
const animate =
  (kind: string) => (value: wr<MotionValue>, config: MotionConfig) => ({
    start: (done?: (result: r<{ finished: boolean }>) => void) => {
      env.native.motion.push(
        `${kind} ${String(config.toValue)} ${config.useNativeDriver ? "native" : "js"}`,
      );
      value.value = config.toValue;
      done?.({ finished: env.native.finishes });
    },
  });

/** A looping or sequenced animation: starting and stopping it is recorded ("loop start", "loop stop"), and it never ends by itself. */
const looped = (kind: string) => () => ({
  start: () => {
    env.native.motion.push(`${kind} start`);
  },
  stop: () => {
    env.native.motion.push(`${kind} stop`);
  },
});

/** Two values multiplied (native-driven in the real thing): the product's current value, from each one's own. */
const multiply = (
  a: r<{ value?: number; current?: number }>,
  b: r<{ value?: number; current?: number }>,
) => ({
  product: [a, b],
  current: (a.current ?? a.value ?? 0) * (b.current ?? b.value ?? 0),
});

export const animated = {
  View: "Animated.View",
  Value: MotionValue,
  multiply,
  timing: animate("timing"),
  spring: animate("spring"),
  sequence: looped("sequence"),
  delay: looped("delay"),
  loop: looped("loop"),
};

/** React Native's easings: the curve itself is not what a test reads, so each is its name. */
export const easing = {
  inOut: (curve: unknown) => curve,
  ease: "ease",
};
