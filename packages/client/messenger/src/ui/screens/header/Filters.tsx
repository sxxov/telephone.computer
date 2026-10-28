import { useEffect, useRef, useState } from "react";
import { Animated, View } from "react-native";
import { ChipBar, type ChipBarProps } from "../../controls/ChipBar";
import { MOTION_ROLES } from "../../theme/motion";

/**
 * How long after pills have been added the fade starts, in milliseconds: two frames. The views of the new bar are
 * created in the commit that brings it, and a fade started in that same commit may not reach views that are not yet
 * on screen (`useCoverReveal` met the same).
 */
const START_AFTER_MS = 34;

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
  const progress = useRef(new Animated.Value(1)).current;
  const [from, setFrom] = useState<r<ChipBarProps> | null>(null);
  // The fade is over: the new bar covers the old one, whole, and the old one is updated under it.
  const [covered, setCovered] = useState(false);
  if (last.current !== bar) {
    if (pillsOf(bar) > pillsOf(last.current) && from === null) {
      // Held at 0 before the commit, so the new bar is never drawn whole for a frame before it fades.
      progress.setValue(0);
      setFrom(last.current);
    }
    last.current = bar;
  }
  useEffect(() => {
    if (from === null || covered) return undefined;
    let live = true;
    const fade = Animated.timing(progress, {
      toValue: 1,
      duration: MOTION_ROLES.loading.reveal,
      // On the JS driver: the page draws again while the fade runs (avatars, rows), and a native-driven opacity is set back to
      // the JS value at each draw, which made the pills vanish for a frame in the capture; a short fade of one bar can be on JS.
      useNativeDriver: false,
    });
    const timer = setTimeout(() => {
      // However the fade ends (a backgrounded app can interrupt it), the new bar is whole and covers the old one.
      if (live) fade.start(() => setCovered(true));
    }, START_AFTER_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [from, covered, progress]);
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
      {from === null ? null : (
        <Animated.View
          // The incoming bar fades as one layer (Android: composited off screen), not each pill's fill and then its
          // words at their own partial alpha: a pill that was already drawn keeps its exact pixels under it (T13).
          needsOffscreenAlphaCompositing
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            opacity: progress,
          }}
        >
          <ChipBar {...bar} />
        </Animated.View>
      )}
    </View>
  );
}
