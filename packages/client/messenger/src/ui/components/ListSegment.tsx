import type { ReactNode } from "react";
import { View } from "react-native";
import { LIST, segmentCorners, type Segment } from "../theme/expressive";
import { useListSurface } from "../theme/surface";
import { useTheme } from "../theme/useTheme";
import { RowDivider, type DividerInset } from "./PlainRow";

/** Where a row sits in its group: whether it starts it and whether it ends it. */
export type Placement = { first: boolean; last: boolean };

/** The segment a placement stands for, as `segmentCorners` reads one. */
function segmentOf(placement: r<Placement>): Segment {
  const index = placement.first ? 0 : 1;
  return { index, count: placement.last ? index + 1 : index + 2 };
}

export type ListSegmentProps = Placement & {
  /** iOS: where the hairline under the row starts, under its text. */
  divider: DividerInset;
  /**
   * The group fills its container instead of sitting inside the screen
   * margins: a sheet that pads its content itself.
   */
  bleed?: boolean;
  children: ReactNode;
};

/**
 * One row of a grouped list that is not a native form (a virtualized list
 * read page by page, a sheet the app draws), framed as a segment of its group
 * so the group reads as one block. Android: the frame `PlainRow segment` draws
 * (M3 Expressive's segmented list, ui.md 1.10): the segment colour of the page
 * under it (`ListLookProvider`: surfaceContainer on the plain page, lighter in
 * Google's Settings look), the large outer and extra small inner corners, 2 dp
 * to the next segment, for any row, not only a `PlainRow`. iOS: the inset
 * grouped list's card, its rows divided by a hairline inset to the text.
 * @deprecated Use `Row` with `segment`, or `ListSection`. Kept for the features that import it until their screen card moves them (UL-30).
 */
export function ListSegment(props: r<ListSegmentProps>) {
  const theme = useTheme();
  const { segment } = useListSurface();
  const ios = theme.platform === "ios";
  const outer = theme.radius.card;
  const top = props.first ? outer : 0;
  const bottom = props.last ? outer : 0;
  return (
    <View
      style={[
        {
          marginHorizontal: props.bleed === true ? 0 : theme.space.lg,
          marginBottom: ios || props.last ? 0 : LIST.gap,
          backgroundColor: ios ? theme.tokens.card : segment,
          overflow: "hidden",
        },
        ios
          ? {
              borderTopLeftRadius: top,
              borderTopRightRadius: top,
              borderBottomLeftRadius: bottom,
              borderBottomRightRadius: bottom,
            }
          : segmentCorners(segmentOf(props)),
      ]}
    >
      {props.children}
      {ios && !props.last && <RowDivider inset={props.divider} />}
    </View>
  );
}
