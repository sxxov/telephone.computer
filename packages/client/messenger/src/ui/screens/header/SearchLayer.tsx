import { useEffect, useRef, useState, type ReactElement } from "react";
import { Animated, StyleSheet, View, type ColorValue } from "react-native";
import { MOTION_ROLES } from "../../theme/motion";

/**
 * iOS: what search shows over a list's rows (W5-home; the owner's walkthrough of 2026-10-29, "opening the search bar in the
 * home screen jumps a lot"). The system bar changes as search starts (the large title gives way and the field moves up)
 * and changes back for Cancel; a list that was swapped for the results in one frame, with the pills gone from under it,
 * jumped against that. The rows stay mounted where they were, and the results are a layer over them that fades in as the
 * bar changes and out again for Cancel, so the whole is one motion, as Mail's and WhatsApp's is, and Cancel finds the rows
 * as they were left.
 *
 * The layer is the page's own tone, so the rows never show through it once it is in; it takes the touches only while
 * search is active. It is drawn from the render that starts search (the fade is started after it, never before the layer
 * exists), and taken away once it has faded out.
 */
export function SearchLayer(
  props: r<{
    /** What search shows; undefined while it is not active. */
    results: ReactElement | undefined;
    /** The page's colour. */
    page: ColorValue;
  }>,
) {
  const active = props.results !== undefined;
  const opacity = useRef(new Animated.Value(active ? 1 : 0)).current;
  const [drawn, setDrawn] = useState(active);
  // What was shown last: the results are gone from the props the moment search ends, and the layer still fades out over them.
  const last = useRef(props.results);
  if (props.results !== undefined) last.current = props.results;
  if (active && !drawn) setDrawn(true);
  // Only a change of `active` is animated: a layer that is there from the start, or never, has nothing to fade.
  const was = useRef(active);
  useEffect(() => {
    if (was.current === active) return undefined;
    was.current = active;
    Animated.timing(opacity, {
      toValue: active ? 1 : 0,
      duration: MOTION_ROLES.duration.fade,
      // The layer is on screen from the commit that starts the fade, but its first frame is a frame later: a value the
      // JS side drives reaches the view whenever it is there.
      useNativeDriver: false,
    }).start((result: r<{ finished: boolean }>) => {
      if (result.finished && !active) setDrawn(false);
    });
    return () => opacity.stopAnimation();
  }, [active, opacity]);
  if (!drawn) return null;
  return (
    <Animated.View
      pointerEvents={active ? "auto" : "none"}
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: props.page, opacity },
      ]}
    >
      {last.current}
    </Animated.View>
  );
}

/**
 * iOS: the rows, kept mounted and in place while search is active (`SearchLayer` fades the results in over them): out of
 * reach of touches and of assistive technology while the results are over them, never unmounted, so the system's bar keeps
 * its scroll view and Cancel finds the rows as they were.
 */
export function KeptRows(
  props: r<{ hidden: boolean; children: ReactElement }>,
) {
  return (
    <View
      style={{ flex: 1 }}
      pointerEvents={props.hidden ? "none" : "auto"}
      accessibilityElementsHidden={props.hidden}
      importantForAccessibility={props.hidden ? "no-hide-descendants" : "auto"}
    >
      {props.children}
    </View>
  );
}
