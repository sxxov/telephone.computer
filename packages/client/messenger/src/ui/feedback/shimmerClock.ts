import { Animated, Easing } from "react-native";
import { MOTION_ROLES } from "../theme/motion";

const { shimmer, breath } = MOTION_ROLES.loading;

/**
 * The one clock every skeleton on the screen reads (OWN-6, T13): a sweep that
 * travels the band across the region and rests, and, under Reduce Motion, a
 * breath. Every placeholder takes its position from the same value, so the
 * band crosses all of them at once and never pulses element by element. It
 * runs only while a shimmer is mounted (`holdClock`), and on the native driver,
 * so a busy JS thread never stutters it.
 */
type Mode = "sweep" | "breath";

type Clock = {
  /** 0 when the band starts, 1 when it has crossed the region. */
  sweep: Animated.Value;
  /** 1 at full opacity, the breath's low at the dip. */
  breath: Animated.Value;
};

let clock: Clock | null = null;
const holders: Record<Mode, number> = { sweep: 0, breath: 0 };
const running: Record<Mode, Animated.CompositeAnimation | null> = {
  sweep: null,
  breath: null,
};

/** The clock's values, made the first time a shimmer asks (so loading the kit starts nothing). */
export function shimmerClock(): Clock {
  clock ??= {
    sweep: new Animated.Value(0),
    breath: new Animated.Value(1),
  };
  return clock;
}

/** The sweep: the band travels for `sweep`, rests for `rest`, and starts again from the start. */
function sweepLoop(): Animated.CompositeAnimation {
  return Animated.loop(
    Animated.sequence([
      Animated.timing(shimmerClock().sweep, {
        toValue: 1,
        duration: shimmer.sweep,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.delay(shimmer.rest),
    ]),
    { resetBeforeIteration: true },
  );
}

/** The breath: down to the low and back, one breath in `period`. */
function breathLoop(): Animated.CompositeAnimation {
  const half = breath.period / 2;
  const step = (toValue: number) =>
    Animated.timing(shimmerClock().breath, {
      toValue,
      duration: half,
      easing: Easing.inOut(Easing.ease),
      useNativeDriver: true,
    });
  return Animated.loop(Animated.sequence([step(breath.low), step(1)]));
}

/**
 * A shimmer is mounted and wants the clock in this mode: it runs while any
 * holder wants it. Returns the release, for the effect's cleanup.
 */
export function holdClock(mode: Mode): () => void {
  holders[mode] += 1;
  if (holders[mode] === 1) {
    const loop = mode === "sweep" ? sweepLoop() : breathLoop();
    running[mode] = loop;
    loop.start();
  }
  return () => {
    holders[mode] -= 1;
    if (holders[mode] > 0) return;
    running[mode]?.stop();
    running[mode] = null;
    // Rest at the start (sweep) or at full strength (breath), so a placeholder that stays is plain.
    if (mode === "sweep") shimmerClock().sweep.setValue(0);
    else shimmerClock().breath.setValue(1);
  };
}
