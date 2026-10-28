import { useMemo } from "react";
import { useSharedValue, type SharedValue } from "react-native-reanimated";
import type { TimelineAnchor } from "./timelineTypes";

/**
 * What the scroll view's own thread needs to put a list that opened at its end back there (`ChatScrollView`): where the end
 * is, and whether the list is still held at it. The reader's first drag, a hold and the list settling end the hold.
 */
export type EndHold = {
  readonly pinned: SharedValue<boolean>;
  readonly end: SharedValue<number>;
};

/**
 * The timeline's anchor, told through to the scroll view's thread: the end's offset (the content's height less the list's,
 * as the layout and content events say it) and the end of the hold (`unpin`, a lift). The JS anchor keeps its own hold as the
 * backstop: it acts on a scroll event a frame or more after the view moved, which is too late for a list shown while the
 * push begins (UL-71); the view's own thread acts in the frame the system moves it.
 */
export function usePinnedEnd(
  anchor: TimelineAnchor,
  active: boolean,
): { anchor: TimelineAnchor; hold: EndHold } {
  const pinned = useSharedValue(active);
  const end = useSharedValue(0);
  return useMemo(() => {
    let height = 0;
    let content = 0;
    const measure = () => {
      end.value = Math.max(0, content - height);
    };
    const unpin = () => {
      pinned.value = false;
    };
    const through: TimelineAnchor = {
      ...anchor,
      onLayout: (event) => {
        height = event.nativeEvent.layout.height;
        measure();
        anchor.onLayout(event);
      },
      onContentSizeChange: (width, size) => {
        content = size;
        measure();
        anchor.onContentSizeChange(width, size);
      },
      unpin: () => {
        unpin();
        anchor.unpin();
      },
      lift: (at) => {
        unpin();
        anchor.lift(at);
      },
    };
    return { anchor: through, hold: { pinned, end } };
  }, [anchor, pinned, end]);
}
