import { useIsFocused } from "expo-router";
import { useRef, type ReactElement } from "react";

/**
 * A screen's drawing, held as it was while another page is above it (the screens behind the top one are frozen,
 * UL-73). A screen directly under the top one cannot be frozen by the navigator (it is still drawn under a sliding
 * push, and animated values stop moving when a frozen tree unmounts them), but nothing it would draw is seen: it is
 * drawn again once, with everything it missed, when it is the top page again. Chats drew 5 to 6 times in the half
 * second after a tap, each time the conversation's queries refreshed what Chats also reads.
 */
export function useHeldBehind(draw: () => ReactElement): ReactElement {
  const focused = useIsFocused();
  const shown = useRef<ReactElement | null>(null);
  if (focused || shown.current === null) shown.current = draw();
  return shown.current;
}
