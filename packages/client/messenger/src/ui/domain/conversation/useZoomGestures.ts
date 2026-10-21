import {
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useExclusiveGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import {
  AT_REST,
  ZOOM,
  closes,
  doubleTapped,
  dragged,
  pinched,
  type Placement,
  type Size,
} from "./mediaZoom";

/** The gesture handler reports velocity in points per second; `zoom.ts` counts per millisecond. */
const PER_SECOND = 1000;

/** Where the photo is, as the values its transform reads. */
type Values = {
  scale: SharedValue<number>;
  x: SharedValue<number>;
  y: SharedValue<number>;
};

/** Two fingers scale the photo by how far they have spread since the pinch began. */
function usePinch(values: r<Values>, size: r<Size>) {
  const { scale, x, y } = values;
  // The scale the pinch began from.
  const from = useSharedValue(1);
  return usePinchGesture({
    onBegin: () => {
      "worklet";
      from.set(scale.get());
    },
    onUpdate: (event) => {
      "worklet";
      const at = pinched(
        { scale: from.get(), x: x.get(), y: y.get() },
        { began: 1, now: event.scale },
        size,
      );
      scale.set(at.scale);
      x.set(at.x);
      y.set(at.y);
    },
  });
}

/**
 * One finger moves a zoomed photo and, at rest, pulls it down; letting go far
 * enough or fast enough closes the viewer, and otherwise a photo at rest
 * springs back.
 */
function usePan(
  values: r<Values>,
  size: r<Size>,
  actions: r<{ settle: (at: r<Placement>) => void; close: () => void }>,
) {
  const { scale, x, y } = values;
  // The place the drag began from.
  const fromX = useSharedValue(0);
  const fromY = useSharedValue(0);
  return usePanGesture({
    onBegin: () => {
      "worklet";
      fromX.set(x.get());
      fromY.set(y.get());
    },
    onUpdate: (event) => {
      "worklet";
      if (scale.get() <= ZOOM.min) {
        // At rest the photo follows one finger down, ready to close.
        if (event.numberOfPointers === 1)
          y.set(Math.max(0, event.translationY));
        return;
      }
      const at = dragged(
        { scale: scale.get(), x: fromX.get(), y: fromY.get() },
        { dx: event.translationX, dy: event.translationY },
        size,
      );
      x.set(at.x);
      y.set(at.y);
    },
    onDeactivate: (event) => {
      "worklet";
      const at = { scale: scale.get(), x: x.get(), y: y.get() };
      const drag = { dy: event.translationY, vy: event.velocityY / PER_SECOND };
      if (!event.canceled && closes(at, drag)) scheduleOnRN(actions.close);
      else if (at.scale <= ZOOM.min) actions.settle(AT_REST);
    },
  });
}

/**
 * The Android photo viewer's gestures and the transform they drive (NU-08):
 * a pinch, a drag and a double tap, as gesture-handler gestures whose callbacks
 * are worklets writing Reanimated values, so all of it runs on the UI thread.
 * The numbers are `zoom.ts`'s. The double tap has priority over the other two,
 * which run together (a pinch moves the photo as it scales it).
 */
export function useZoomGestures(size: r<Size>, onClose: () => void) {
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const settle = (at: r<Placement>) => {
    "worklet";
    scale.set(withSpring(at.scale));
    x.set(withSpring(at.x));
    y.set(withSpring(at.y));
  };
  const values = { scale, x, y };
  const pinch = usePinch(values, size);
  const pan = usePan(values, size, { settle, close: onClose });
  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: () => {
      "worklet";
      settle(doubleTapped({ scale: scale.get(), x: x.get(), y: y.get() }));
    },
  });
  return {
    gesture: useExclusiveGestures(
      doubleTap,
      useSimultaneousGestures(pinch, pan),
    ),
    moved: useAnimatedStyle(() => ({
      transform: [
        { translateX: x.get() },
        { translateY: y.get() },
        { scale: scale.get() },
      ],
    })),
  };
}
