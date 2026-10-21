import { useEffect } from "react";
import { usePanGesture } from "react-native-gesture-handler";
import {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { CONVERSATION } from "../../theme/conversation";
import { sheetCollapses, sheetOffset } from "./gestures";

/**
 * The reply sheet's drag (C137): a drag down on its handle or its attached
 * message moves it with the finger, and letting go past about 300 points, or
 * with a flick, shrinks it back into its strip; otherwise it springs back up.
 * As it appears it rises into place. All of it runs on the UI thread; only the
 * collapse crosses to JavaScript. Reanimated's springs follow the system's
 * Reduce Motion by themselves.
 */
export function useSheetDrag(onCollapse: () => void) {
  const { startY, failX, rise } = CONVERSATION.sheet.drag;
  const y = useSharedValue<number>(rise);
  useEffect(() => {
    y.set(withSpring(0));
  }, []);
  const gesture = usePanGesture({
    activeOffsetY: startY,
    failOffsetX: [-failX, failX],
    onUpdate: (event) => {
      "worklet";
      y.set(sheetOffset(event.translationY));
    },
    onDeactivate: (event) => {
      "worklet";
      if (
        !event.canceled &&
        sheetCollapses(event.translationY, event.velocityY)
      )
        scheduleOnRN(onCollapse);
      else y.set(withSpring(0));
    },
  });
  const moved = useAnimatedStyle(() => ({
    transform: [{ translateY: y.get() }],
  }));
  return { gesture, moved };
}
