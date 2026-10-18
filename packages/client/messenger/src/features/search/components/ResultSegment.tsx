import type { ReactNode } from "react";
import { View } from "react-native";
import { RowDivider, type DividerInset } from "../../../ui/components/PlainRow";
import { useTheme } from "../../../ui/theme/useTheme";
import type { Placed } from "../items";

/** The corner of an Android segment that meets its neighbour, as the native form's Material list draws it. */
const INNER_RADIUS = 4;

/** The space between Android segments, as the native form's Material list leaves it. */
const SEGMENT_GAP = 2;

export type ResultSegmentProps = Placed & {
  /** Where the iOS hairline under the row starts: under its text. */
  inset: DividerInset;
  children: ReactNode;
};

/**
 * One row of a Search section, drawn as a segment of that section's group, so
 * that each section reads as one block under its header rather than rows
 * loose on the page (the owner's review). iOS: the inset grouped list's card,
 * its rows divided by a hairline inset to the text. Android: Material 3
 * Expressive's segmented list, each row a segment with large outer corners,
 * small inner ones and a 2 dp gap. It is the look of the native form's
 * sections (`FormSection`), drawn here because Search's list stays
 * virtualized and read page by page.
 */
export function ResultSegment(props: r<ResultSegmentProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const outer = theme.radius.card;
  const inner = ios ? 0 : INNER_RADIUS;
  const top = props.first ? outer : inner;
  const bottom = props.last ? outer : inner;
  return (
    <View
      style={{
        marginHorizontal: theme.space.lg,
        marginBottom: ios || props.last ? 0 : SEGMENT_GAP,
        backgroundColor: theme.tokens.card,
        overflow: "hidden",
        borderTopLeftRadius: top,
        borderTopRightRadius: top,
        borderBottomLeftRadius: bottom,
        borderBottomRightRadius: bottom,
      }}
    >
      {props.children}
      {ios && !props.last && <RowDivider inset={props.inset} />}
    </View>
  );
}
