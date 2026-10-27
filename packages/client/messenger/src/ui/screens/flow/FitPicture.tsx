import { useEffect, useState, type ReactElement } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { HIDDEN } from "../../primitives/a11y";

/**
 * How small a page's picture is drawn, as a share of its own height, before
 * the page scrolls instead: the picture gives way down to here, never to
 * nothing.
 */
const SMALLEST = 0.55;

/** How far apart two heights are before the picture is drawn again: layout's rounding, not a change. */
const SETTLED = 1;

/** What a page's picture does when the page is taller than the room it has. */
export type PictureFit = {
  /** The height it is drawn at, or null at its own. */
  height: number | null;
  /** Its own height, once laid out. */
  natural: number | null;
  onNatural: (height: number) => void;
};

/**
 * A page that must fit above its action area gives the picture's height up
 * first (AD3-5): `room` is the height the page's blocks may take (the scroll
 * view's height less the bar above and the area below), `blocks` what they
 * take now. The picture is drawn smaller by the overflow, to `SMALLEST` of its
 * own height and no further; what still does not fit scrolls, and ends clear
 * of the area. Every change of the page's words or text size measures again,
 * and a picture that has room again grows back.
 */
export function usePictureFit(
  room: number | null,
  blocks: number | null,
): PictureFit {
  const [natural, setNatural] = useState<number | null>(null);
  const [drawn, setDrawn] = useState<number | null>(null);
  // Only a new measurement moves the picture, so the height it was just given is never judged against the blocks'
  // height from before it (the layout that follows measures again).
  useEffect(() => {
    if (natural === null || room === null || blocks === null) return;
    setDrawn((current: number | null) => {
      const now = current ?? natural;
      const wanted = Math.min(
        natural,
        Math.max(natural * SMALLEST, now - (blocks - room)),
      );
      if (Math.abs(wanted - now) < SETTLED) return current;
      return natural - wanted < SETTLED ? null : wanted;
    });
  }, [room, blocks, natural]);
  return { height: drawn, natural, onNatural: setNatural };
}

/**
 * The picture at the height `fit` gives it: its own box, drawn as large as the
 * page leaves room for, scaled from its top and leading edge, so what the
 * picture draws at its edge (the row of chat apps' logos under a Space's
 * welcome) stays where it was, on the page's margin, as the words and tiles
 * around it do (AD4-13). A transform does not move the layout, so the box
 * around it takes the smaller height and the blocks under it move up.
 */
export function FitPicture(
  props: r<{ fit: PictureFit; children: ReactElement | undefined }>,
) {
  const { fit } = props;
  const scale =
    fit.height === null || fit.natural === null ? 1 : fit.height / fit.natural;
  return (
    <View
      {...HIDDEN}
      style={
        fit.height === null
          ? undefined
          : { height: fit.height, overflow: "hidden" }
      }
    >
      <View
        onLayout={(event: r<LayoutChangeEvent>) =>
          fit.onNatural(event.nativeEvent.layout.height)
        }
        style={
          scale === 1
            ? undefined
            : { transform: [{ scale }], transformOrigin: "top left" }
        }
      >
        {props.children}
      </View>
    </View>
  );
}
