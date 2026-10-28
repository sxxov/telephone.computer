import { useIsFocused } from "expo-router";
import { useRef, type ReactElement } from "react";

/**
 * A screen's drawing, held as it was while another page is above it (the screens behind the top one are frozen,
 * UL-73). A screen directly under the top one cannot be frozen by the navigator (it is still drawn under a sliding
 * push, and animated values stop moving when a frozen tree unmounts them), but nothing it would draw is seen: it is
 * drawn again once, with everything it missed, when it is the top page again. Chats drew 5 to 6 times in the half
 * second after a tap, each time the conversation's queries refreshed what Chats also reads.
 *
 * Only a page that has been the top one and is now covered is held. The page being pushed is not focused until its
 * push ends: it draws every update of its own transition (its header, composer and placeholders), or it slides in
 * as a blank page and lands all at once.
 */
export function useHeldBehind(draw: () => ReactElement): ReactElement {
  const focused = useIsFocused();
  const shown = useRef<ReactElement | null>(null);
  const wasTop = useRef(false);
  if (focused) wasTop.current = true;
  if (focused || !wasTop.current || shown.current === null)
    shown.current = draw();
  return shown.current;
}
