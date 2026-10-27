import { useRef, useState } from "react";
import { PixelRatio } from "react-native";
import {
  frame,
  onGeometryChange,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";

/** A height that differs by less than this, in points, is the same height: it ends the report of a geometry that settled. */
const SAME = 0.01;

/** Taken off before a height is rounded up to a pixel, so a height that is already whole by a float's error does not grow a pixel (and then another, as each measure follows the last). */
const WHOLE = 0.05;

/**
 * A native row's content measured, and set at least as tall as its height
 * rounded up to a whole pixel: the row's modifiers (N4). SwiftUI sizes a list
 * row from its words, whose line heights are not whole pixels (a title and a
 * subtitle come to 40.2 pt), so the rows of a group stood at fractional
 * positions and each pair of neighbouring fills met on a pixel neither covered:
 * a line of the page's colour across the card under every second row. With the
 * height whole, every boundary lies on a pixel and the fills meet.
 *
 * The content is measured inside the minimum it is given, so the measure is
 * the words' own height and follows a change of text size either way; the report
 * goes to one listener, the first, which only sets state.
 */
export function useWholePixels(): ModifierConfig[] {
  const [natural, setNatural] = useState<number | null>(null);
  const measure = useRef(
    onGeometryChange((box: r<{ height: number }>) =>
      setNatural((was: number | null) =>
        was !== null && Math.abs(was - box.height) < SAME ? was : box.height,
      ),
    ),
  );
  const scale = PixelRatio.get();
  // The same two modifiers every time, a minimum of nothing until the first report: a modifier added later would change the view's structure, and SwiftUI would build the row's content again.
  return [
    measure.current,
    frame({
      minHeight:
        natural === null ? 0 : Math.ceil(natural * scale - WHOLE) / scale,
    }),
  ];
}
