import { useState } from "react";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../ui/theme/useTheme";

/** The composer sits this far above the keyboard; with the keyboard down it sits above the home indicator. */
const KEYBOARD_GAP = 8;
/** The room between the newest message and the composer, and between the bar and the first message. */
export const ABOVE_COMPOSER = 8;
const BELOW_HEADER = 8;

/**
 * Where the timeline's content starts and ends, and where the composer rests:
 * a little below the native bar (the list's automatic content inset starts it
 * below the bar itself) and above the floating composer, whose height it
 * measures. Everything here is for the keyboard down; keyboard-controller
 * moves the composer (`KeyboardStickyView`) and lifts the list
 * (`KeyboardChatScrollView`) from there, frame by frame, so none of it changes
 * as the keyboard comes.
 *
 * `dock` is the composer's distance from the screen's bottom: the home
 * indicator's height, or more. `bottom` is where the content ends: just above
 * the composer. `timelineBottom` is the list's own padding below its content:
 * `bottom`, less the home indicator's height on iOS, where the list's
 * automatic content inset already adds it. `keyboardOffset` is how much less
 * than its height the keyboard moves the composer and lifts the list, since
 * both already stand `dock` off the bottom but are to sit only `KEYBOARD_GAP`
 * above the keyboard.
 */
export function useFloatingLayout() {
  const insets = useSafeAreaInsets();
  const ios = useTheme().platform === "ios";
  const keyboard = useKeyboardState((state) => state.isVisible);
  const [composerHeight, setComposerHeight] = useState(0);
  const dock = Math.max(insets.bottom, KEYBOARD_GAP);
  const bottom = composerHeight + dock + ABOVE_COMPOSER;
  return {
    top: BELOW_HEADER,
    dock,
    keyboard,
    bottom,
    keyboardOffset: dock - KEYBOARD_GAP,
    timelineBottom: ios ? bottom - insets.bottom : bottom,
    setComposerHeight,
  };
}
