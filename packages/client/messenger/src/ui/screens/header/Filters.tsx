import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { ChipBar, type ChipBarProps } from "../../controls/ChipBar";
import { MOTION_ROLES } from "../../theme/motion";

/**
 * How long after pills have been added the fade starts, in milliseconds: the kit's settle for native content that
 * mounts under a cover (`MOTION_ROLES.loading.settle`). The new bar is Compose or SwiftUI, drawn a frame or two after
 * React hands its views over, and on a loaded phone the first composition took longer than a short fade: a fade
 * started with the views (34 ms) ran its 200 ms before the pills were drawn once, and they cut in whole (LAUNCH-8). The
 * bar is invisible until the fade starts, so the wait is never seen.
 */
const START_AFTER_MS = MOTION_ROLES.loading.settle;

/**
 * How long the incoming bar stays on top, whole, after its fade, while the bar under it is brought up to date: six
 * frames. Swapping the two in one commit left the pills out for a frame or two (the native row recomposes after the
 * view above it is gone): they blinked on and off at the end of the fade on a slow launch.
 */
const SETTLE_MS = 100;

/** How many pills a bar draws, the add button's included. */
function pillsOf(bar: r<ChipBarProps>): number {
  return bar.items.length + (bar.add === undefined ? 0 : 1);
}

/**
 * The incoming bar: one layer, mounted invisible and brought in by one timing that runs on the UI thread, so a busy JS
 * thread (the rest of a launch) can only start it late and never cut it: the pills of a launch whose Spaces arrive after
 * the first frame cut in whole at 9.16 s on the JS driver, which stalled with the page (LAUNCH-7). It is composited off
 * screen (Android), not each pill's fill and then its words at their own partial alpha: a pill that was already drawn
 * keeps its exact pixels under it (T13).
 */
function Incoming(props: r<{ bar: ChipBarProps; onFaded: () => void }>) {
  const { onFaded } = props;
  const opacity = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  useEffect(() => {
    const timer = setTimeout(() => {
      // However the fade ends (a backgrounded app can interrupt it), the new bar is whole and covers the old one.
      opacity.set(
        withTiming(1, { duration: MOTION_ROLES.loading.reveal }, () => {
          "worklet";
          scheduleOnRN(onFaded);
        }),
      );
    }, START_AFTER_MS);
    return () => clearTimeout(timer);
  }, [opacity, onFaded]);
  return (
    <Animated.View
      needsOffscreenAlphaCompositing
      style={[{ position: "absolute", top: 0, left: 0, right: 0 }, style]}
    >
      <ChipBar {...props.bar} />
    </Animated.View>
  );
}

/**
 * The filter pills under the search, drawn at once with every pill the phone knows (C146): All, New Space and the
 * Spaces it already has by name. A count or a Space still being read is a slot of its own in the bar's pills
 * (`ChipBar`), never a reason to hide the bar or hold the others back.
 *
 * Pills that arrive once the bar is on screen (the Spaces and New Space of a first launch, which come together) fade
 * in, on every path: the bar as it was stays drawn, and the whole new bar, mounted invisible, fades in over it as one
 * layer for the whole fade, so the pills that were there are the same pixels under the same pixels and only the new
 * ones appear, in the places they keep. It then stays on top while the bar under it is brought up to date, and is only
 * taken away after (T13, C146).
 */
export function Filters(props: r<{ bar: ChipBarProps }>) {
  const { bar } = props;
  const last = useRef(bar);
  const [from, setFrom] = useState<r<ChipBarProps> | null>(null);
  // The fade is over: the new bar covers the old one, whole, and the old one is updated under it.
  const [covered, setCovered] = useState(false);
  if (last.current !== bar) {
    if (pillsOf(bar) > pillsOf(last.current) && from === null)
      setFrom(last.current);
    last.current = bar;
  }
  const faded = useCallback(() => setCovered(true), []);
  useEffect(() => {
    if (!covered) return undefined;
    const timer = setTimeout(() => {
      setFrom(null);
      setCovered(false);
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [covered]);
  return (
    <View>
      <ChipBar {...(from === null || covered ? bar : from)} />
      {from === null ? null : <Incoming bar={bar} onFaded={faded} />}
    </View>
  );
}
