import type { ReactNode } from "react";
import {
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import type { Size } from "./mediaZoom";
import { useZoomGestures } from "./useZoomGestures";

/**
 * Android's zoom (React Native's own scroll view does not zoom there): the
 * photo under gesture-handler gestures that pinch it, move it when it is
 * zoomed, zoom it with a double tap and close the viewer with a pull down at
 * rest (`useZoomGestures`), moved by a Reanimated transform on the UI thread.
 */
export function MediaZoomAndroid(
  props: r<{ size: Size; onClose: () => void; children: ReactNode }>,
) {
  const { gesture, moved } = useZoomGestures(props.size, props.onClose);
  return (
    <GestureHandlerRootView style={props.size}>
      <GestureDetector gesture={gesture}>
        <Animated.View style={[props.size, moved]}>
          {props.children}
        </Animated.View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}
