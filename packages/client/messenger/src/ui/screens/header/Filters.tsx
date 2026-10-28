import { useCallback, useEffect, useRef, useState } from "react";
import { View, type ColorValue } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { ChipBar, type ChipBarProps } from "../../controls/ChipBar";
import { useSurface } from "../../primitives/surfaceContext";
import { MOTION_ROLES } from "../../theme/motion";
import { useTheme } from "../../theme/useTheme";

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
 * Android: pills that arrive once the bar is on screen (the Spaces and New Space of a first launch, which come
 * together) fade in: the bar as it was stays drawn, and the whole new bar, mounted invisible, fades in over it as one
 * layer for the whole fade, so the pills that were there are the same pixels under the same pixels and only the new
 * ones appear, in the places they keep. It then stays on top while the bar under it is brought up to date, and is only
 * taken away after (T13, C146).
 */
function CoveredFilters(props: r<{ bar: ChipBarProps }>) {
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

/** How far past the last old pill's trailing edge the cover starts, in points: under the pills' gap, so the old pill's own soft edge is not covered. */
const COVER_GAP = 4;

/** The cover of the arriving pills: the surface's colour over the bar to the right of the old pills, fading to nothing by one timing on the UI thread. */
function Cover(
  props: r<{ left: number; fill: ColorValue; onDone: () => void }>,
) {
  const { onDone } = props;
  const opacity = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  useEffect(() => {
    const timer = setTimeout(() => {
      opacity.set(
        withTiming(0, { duration: MOTION_ROLES.loading.reveal }, () => {
          "worklet";
          scheduleOnRN(onDone);
        }),
      );
    }, START_AFTER_MS);
    return () => clearTimeout(timer);
  }, [opacity, onDone]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          top: 0,
          bottom: 0,
          left: props.left,
          right: 0,
          backgroundColor: props.fill,
        },
        style,
      ]}
    />
  );
}

/**
 * iOS: one bar, always the live one, with its glass drawn the one way it is drawn at rest. The pills that come after the
 * bar is first on screen (the Spaces and New Space of a first launch, which come together) are drawn at once, under a
 * cover of the surface's colour that starts at the old pills' trailing edge and fades away: the pills were never
 * touched, and the bar at the end of the fade is the bar at rest, with nothing swapped after it. A copy of the bar
 * faded in over the first drew its glass lighter and snapped to the live one seconds later (LAUNCH-8 New 1), and glass
 * under a fractional opacity draws dark rims.
 */
function ArrivingFilters(props: r<{ bar: ChipBarProps }>) {
  const { bar } = props;
  const theme = useTheme();
  const surface = useSurface(theme);
  const lastKey = bar.items.at(-1)?.key;
  const drawn = useRef<number>(pillsOf(bar));
  // The last old pill's trailing edge, as the bar reports it, and the pill that reports it: the last of the bar as it was.
  const edge = useRef<number | null>(null);
  const edgeKey = useRef<string | undefined>(lastKey);
  const [cover, setCover] = useState<number | null>(null);
  const onEdge = useCallback((right: number) => {
    edge.current = right;
  }, []);
  if (pillsOf(bar) > drawn.current && cover === null && edge.current !== null)
    setCover(edge.current + COVER_GAP);
  drawn.current = pillsOf(bar);
  const done = useCallback(() => {
    setCover(null);
    edgeKey.current = lastKey;
  }, [lastKey]);
  return (
    <View>
      <ChipBar
        {...bar}
        {...(edgeKey.current === undefined
          ? {}
          : { edge: { key: edgeKey.current, onEdge } })}
      />
      {cover === null ? null : (
        <Cover left={cover} fill={surface.fill} onDone={done} />
      )}
    </View>
  );
}

/**
 * The filter pills under the search, drawn at once with every pill the phone knows (C146): All, New Space and the
 * Spaces it already has by name. A count or a Space still being read is a slot of its own in the bar's pills
 * (`ChipBar`), never a reason to hide the bar or hold the others back. Pills that arrive once the bar is on screen fade
 * in on both platforms (T13, C146): on iOS the live bar's new pills come out from under a cover (`ArrivingFilters`), on
 * Android a whole new bar fades in over the old one (`CoveredFilters`).
 */
export function Filters(props: r<{ bar: ChipBarProps }>) {
  const theme = useTheme();
  return theme.platform === "ios" ? (
    <ArrivingFilters bar={props.bar} />
  ) : (
    <CoveredFilters bar={props.bar} />
  );
}
