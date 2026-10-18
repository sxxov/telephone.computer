import { useEffect } from "react";
import { usePanGesture } from "react-native-gesture-handler";
import {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { sheetCollapses, sheetOffset } from "./gestures";

/** A drag starts to move the sheet once it has gone this far down, and fails once it has gone this far sideways. */
const START_Y = 8;
const FAIL_X = 24;
/** The sheet rises into place from this far below where it rests. */
const RISE = 32;

/**
 * The reply sheet's drag (C137): a drag down on its handle or its attached
 * message moves it with the finger, and letting go past about 300 points, or
 * with a flick, shrinks it back into its strip; otherwise it springs back up.
 * As it appears it rises into place. All of it runs on the UI thread; only the
 * collapse crosses to JavaScript. Reanimated's springs follow the system's
 * Reduce Motion by themselves.
 */
export function useSheetDrag(onCollapse: () => void) {
  const y = useSharedValue(RISE);
  useEffect(() => {
    y.set(withSpring(0));
  }, []);
  const gesture = usePanGesture({
    activeOffsetY: START_Y,
    failOffsetX: [-FAIL_X, FAIL_X],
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

/** Where the sheet may reach, from the screen's height and what is around it. */
type Room = {
  /** The window's height. */
  window: number;
  /** The status bar and the app bar above the timeline. */
  above: number;
  /** The composer's area below the sheet, from the screen's bottom. */
  below: number;
  /** The keyboard's height while it is up; 0 while it is down. */
  keyboard: number;
};

/** The least the sheet is given, so its handle, message and Ask field always show. */
const LEAST = 200;
/** With the keyboard down the sheet takes at most this share of the window: about half the screen (C132). */
const MOST_SHARE = 0.6;

/**
 * How tall the sheet may be: what is left between the app bar and the
 * composer (above the keyboard while it is up), and at most about half the
 * screen while the keyboard is down, so the timeline shows above it. Its
 * suggestions scroll inside it when they need more.
 *
 * @public Used by the conversation and by the sheet's unit tests.
 */
export function sheetRoom(room: r<Room>): number {
  const left = room.window - room.above - room.below - room.keyboard;
  const most =
    room.keyboard > 0 ? left : Math.min(left, room.window * MOST_SHARE);
  return Math.max(LEAST, Math.round(most));
}
