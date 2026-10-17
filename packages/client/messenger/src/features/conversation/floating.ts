import { useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../ui/theme/useTheme";
import { useKeyboardOpen } from "../composer/hooks/useKeyboardOpen";

/** The composer sits this far above the keyboard; otherwise above the home indicator. */
const KEYBOARD_GAP = 8;
/** The room between the newest message and the composer, and between the bar and the first message. */
export const ABOVE_COMPOSER = 8;
const BELOW_HEADER = 8;

/**
 * Where the timeline's content starts and ends: a little below the native bar
 * (the list's automatic content inset starts it below the bar itself) and
 * above the floating composer, whose height it measures; and where the
 * composer sits, above the keyboard or the home indicator. `bottom` is also
 * where a sheet over the timeline rests: just above the composer.
 * `timelineBottom` is the list's own padding below its content: `bottom`,
 * less the home indicator's height on iOS while the keyboard is down, where
 * the list's automatic content inset already adds it.
 */
export function useFloatingLayout() {
  const insets = useSafeAreaInsets();
  const ios = useTheme().platform === "ios";
  const keyboard = useKeyboardOpen();
  const [composerHeight, setComposerHeight] = useState(0);
  const dock = keyboard ? KEYBOARD_GAP : Math.max(insets.bottom, KEYBOARD_GAP);
  const bottom = composerHeight + dock + ABOVE_COMPOSER;
  return {
    top: BELOW_HEADER,
    dock,
    keyboard,
    bottom,
    timelineBottom: ios && !keyboard ? bottom - insets.bottom : bottom,
    setComposerHeight,
  };
}
