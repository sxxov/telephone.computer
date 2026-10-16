import { useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHeaderInset } from "../../ui/shell/ScreenHeader";
import { useKeyboardOpen } from "../composer/hooks/useKeyboardOpen";
import { TITLE_EXTRA } from "./components/ConversationHeader";

/** The composer sits this far above the keyboard; otherwise above the home indicator. */
const KEYBOARD_GAP = 8;
/** The room between the newest message and the composer, and between the header's controls and the first message. */
export const ABOVE_COMPOSER = 8;
const BELOW_HEADER = 8;

/**
 * Where the timeline's content starts and ends: below the floating header and
 * above the floating composer, whose height it measures; and where the
 * composer sits, above the keyboard or the home indicator. `bottom` is also
 * where a sheet over the timeline rests: just above the composer.
 */
export function useFloatingLayout() {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOpen();
  const [composerHeight, setComposerHeight] = useState(0);
  const top = useHeaderInset(TITLE_EXTRA) + BELOW_HEADER;
  const dock = keyboard ? KEYBOARD_GAP : Math.max(insets.bottom, KEYBOARD_GAP);
  return {
    top,
    dock,
    keyboard,
    bottom: composerHeight + dock + ABOVE_COMPOSER,
    setComposerHeight,
  };
}
