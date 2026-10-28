import { useState } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fieldHeight, firstFrameLines } from "../../ui/fields/MessageInput";
import { COMPOSER } from "../../ui/theme/composer";
import { useTheme } from "../../ui/theme/useTheme";

/** The composer sits this far above the keyboard; with the keyboard down it sits above the home indicator. */
const KEYBOARD_GAP = 8;
/** The room between the newest message and the composer, and between the bar and the first message. */
const ABOVE_COMPOSER = 8;
const BELOW_HEADER = 8;
/** A notice (a snackbar) rests this far above the composer: the room of its own side margins, so it floats with even air (AD5-5). */
const NOTICE_ABOVE_COMPOSER = 16;

/**
 * Where the timeline's content starts and ends, and where the composer rests:
 * a little below the native bar (the list's automatic content inset starts it
 * below the bar itself) and above the floating composer, whose height it
 * measures. Everything here is for the keyboard down; keyboard-controller
 * moves the composer (`KeyboardStickyView`) and lifts the list
 * (`KeyboardChatScrollView`) from there, frame by frame, so none of it changes
 * as the keyboard comes.
 *
 * `notice` is how far up a snackbar rests: above the composer, with room.
 *
 * `dock` is the composer's distance from the screen's bottom: the home
 * indicator's height, or more. `bottom` is where the content ends: just above
 * the composer. `timelineBottom` is the list's own padding below its content:
 * `bottom`, less the home indicator's height on iOS, where the list's
 * automatic content inset already adds it. `keyboardOffset` is how much less
 * than its height the keyboard moves the composer and lifts the list, since
 * both already stand `dock` off the bottom but are to sit only `KEYBOARD_GAP`
 * above the keyboard.
 *
 * `draft` is the text the field holds when the screen opens: the composer's height in the first frame is the field's
 * for those words (`firstFrameLines`, the count the field itself starts from), so the list's room above it and the
 * field are laid out in one commit and the history does not move a draft's lines when the field is measured.
 */
export function useFloatingLayout(draft: string) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const window = useWindowDimensions();
  const ios = theme.platform === "ios";
  // The composer's height at one line, its own from the first frame (the measure then equals it): the placeholder messages and the list rest where they will, and nothing moves when the composer is first measured (OWN-6).
  // The room the reply's strip takes in the dock (its height and the gap above the row): the timeline rises with it on the strip's own spring, so it is not part of the list's padding (OWN-2).
  const [strip, setStrip] = useState(0);
  const [composerHeight, setComposerHeight] = useState(() =>
    fieldHeight(
      theme,
      window.fontScale,
      firstFrameLines(theme, window, draft),
      ios ? theme.size.hit : COMPOSER.android.fieldHeight,
    ),
  );
  const dock = Math.max(insets.bottom, KEYBOARD_GAP);
  const bottom = composerHeight + dock + ABOVE_COMPOSER;
  // The list's padding below its content is the dock without the strip: the strip's room is `rise`, spring-driven.
  const padded = bottom - strip;
  return {
    notice: composerHeight + dock + NOTICE_ABOVE_COMPOSER,
    top: BELOW_HEADER,
    dock,
    bottom,
    keyboardOffset: dock - KEYBOARD_GAP,
    timelineBottom: ios ? padded - insets.bottom : padded,
    rise: strip,
    setStrip,
    setComposerHeight,
  };
}
