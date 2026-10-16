import { useCallback, useRef, useState, type RefObject } from "react";
import type { View } from "react-native";
import type { Rect } from "./popoverPlacement";

export type Anchor = {
  /** Goes on a view that wraps what the popover points at (`collapsable={false}`, so it exists natively). */
  ref: RefObject<View | null>;
  /** The view's box in window coordinates once opened; null while closed. */
  rect: Rect | null;
  /** Measures the view where it is now and opens. */
  open: () => void;
  close: () => void;
};

/**
 * The anchor of a popover: the box of the view it points at is measured when
 * the person taps, so a popover opens where the view is however far its list
 * has scrolled.
 */
export function useAnchor(): Anchor {
  const ref = useRef<View>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const open = useCallback(() => {
    ref.current?.measureInWindow(
      (x: number, y: number, width: number, height: number) =>
        setRect({ x, y, width, height }),
    );
  }, []);
  const close = useCallback(() => setRect(null), []);
  return { ref, rect, open, close };
}
