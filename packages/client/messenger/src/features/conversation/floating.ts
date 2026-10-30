import { useState } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSoftEdge } from "../../ui/domain/conversation/softEdge";
import { fieldHeight, firstFrameLines } from "../../ui/fields/messageLines";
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
 * On iOS the system's soft scroll edge reaches `useSoftEdge()` above the composer's glass, and the list's end room includes it
 * (`timelineBottom`, `rest`): the newest message at rest sits wholly above the edge, so none of it is faded or blurred, and only
 * what is scrolled under the edge softens. The reply sheet's and the notice's measures (`bottom`, `notice`) stay the glass's own.
 *
 * `docked` is a composer whose growth is the dock's: its row is one line high. `draft` is the text the field holds when the screen opens: the composer's height in the first frame is the field's
 * for those words (`firstFrameLines`, the count the field itself starts from), so the list's room above it and the
 * field are laid out in one commit and the history does not move a draft's lines when the field is measured.
 */
export function useFloatingLayout(draft: string, docked = false) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const window = useWindowDimensions();
  const ios = theme.platform === "ios";
  // The composer's height at one line, its own from the first frame (the measure then equals it): the placeholder messages and the list rest where they will, and nothing moves when the composer is first measured (OWN-6).
  const [composerHeight, setComposerHeight] = useState(() =>
    fieldHeight(
      theme,
      window.fontScale,
      // A docked composer's row is one line high whatever its field holds: the field's growth is the dock's (`FieldGrowth`), which the list's end room has; counting the draft's lines here as well was the room twice until the composer was measured.
      docked ? 1 : firstFrameLines(theme, window, draft),
      ios ? theme.size.hit : COMPOSER.android.fieldHeight,
    ),
  );
  // The row's own height (the field), from its own layout, which arrives in the same batch as the dock's: what is above the row (the reply's strip or sheet, the notices, the gap) is the dock's height less the row's, taken from one commit, never from a later report of the strip's own (UL-71-PUSH-6 item 2).
  const [rowHeight, setRowHeight] = useState<number | null>(null);
  const soft = useSoftEdge();
  const dock = Math.max(insets.bottom, KEYBOARD_GAP);
  const bottom = composerHeight + dock + ABOVE_COMPOSER;
  // Where the newest message rests: above the glass, and above the soft edge that reaches over it.
  const rest = bottom + soft;
  // What the dock holds above its row: the room the timeline makes as one animated value (`rise`), on the strip's own spring as the strip comes and goes (OWN-2) and at once as the reply sheet comes and goes, so the list's end is the row's room plus that one value in every frame.
  const above =
    rowHeight === null ? 0 : Math.max(0, composerHeight - rowHeight);
  // The list's padding below its content is the dock without what is above its row.
  const padded = rest - above;
  return {
    notice: composerHeight + dock + NOTICE_ABOVE_COMPOSER,
    top: BELOW_HEADER,
    dock,
    bottom,
    rest,
    keyboardOffset: dock - KEYBOARD_GAP,
    timelineBottom: ios ? padded - insets.bottom : padded,
    rise: above,
    setRowHeight,
    setComposerHeight,
  };
}
