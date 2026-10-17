import { useRef, type ReactNode } from "react";
import { Animated, PanResponder } from "react-native";
import { zoomGesture, type ZoomGesture } from "../zoom-gesture";
import type { Placement, Size } from "../zoom";

/**
 * Android's zoom (React Native's own scroll view does not zoom there): the
 * photo's transform is driven by the touch gesture of `zoomGesture`, which
 * pinches, moves a zoomed photo, zooms with a double tap and closes by a pull
 * down at rest.
 */
export function ZoomPan(
  props: r<{ size: Size; onClose: () => void; children: ReactNode }>,
) {
  const scale = useRef(new Animated.Value(1)).current;
  const x = useRef(new Animated.Value(0)).current;
  const y = useRef(new Animated.Value(0)).current;
  // The gesture is made once; it reads the latest size and close through this.
  const latest = useRef(props);
  latest.current = props;
  const gesture = useRef<ZoomGesture | null>(null);
  gesture.current ??= zoomGesture({
    size: () => latest.current.size,
    close: () => latest.current.onClose(),
    show: (at: r<Placement>, how: "follow" | "settle") => {
      const targets = [
        [scale, at.scale],
        [x, at.x],
        [y, at.y],
      ] as const;
      for (const [value, to] of targets) {
        if (how === "follow") value.setValue(to);
        else
          Animated.spring(value, {
            toValue: to,
            useNativeDriver: true,
          }).start();
      }
    },
  });
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: (event) =>
        gesture.current?.grant(event.nativeEvent.timestamp),
      onPanResponderMove: (event, drag) =>
        gesture.current?.move(event.nativeEvent.touches, drag),
      onPanResponderRelease: (event, drag) =>
        gesture.current?.release(event.nativeEvent.timestamp, drag),
      onPanResponderTerminate: () => gesture.current?.terminate(),
    }),
  ).current;
  return (
    <Animated.View
      {...responder.panHandlers}
      style={{
        width: props.size.width,
        height: props.size.height,
        transform: [{ translateX: x }, { translateY: y }, { scale }],
      }}
    >
      {props.children}
    </Animated.View>
  );
}
