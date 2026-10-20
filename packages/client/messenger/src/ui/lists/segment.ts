import { createContext, useContext } from "react";
import type { ColorValue } from "react-native";
import type { Segment } from "../primitives/vocabulary";
import type { Theme } from "../theme/theme";

/**
 * The one segment model (ui-library.md §7.3): where a row sits in its group.
 * A `ListSection` gives each of its rows its place through this context; a
 * virtualised list passes `segment` to each row itself, as it draws them one
 * at a time.
 */
export const SegmentContext = createContext<Segment | undefined>(undefined);

/** A row's place: its own `segment`, else the one its section gives it. */
export function useSegment(
  own: r<Segment> | undefined,
): r<Segment> | undefined {
  const given = useContext(SegmentContext);
  return own ?? given;
}

/**
 * What a row is drawn on (§0 R-1): a group's raised surface, lighter than
 * the page; a full-bleed list is the iOS chat list's plain page, and on
 * Android the one raised container the chat list sits in.
 */
export function rowFill(theme: r<Theme>, grouped: boolean): ColorValue {
  const { surface } = theme.color;
  return grouped || theme.platform === "android"
    ? surface.screen.raised
    : surface.plain;
}
