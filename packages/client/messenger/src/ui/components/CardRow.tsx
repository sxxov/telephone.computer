import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { corners, cornerStyle } from "../theme/radius";
import type { Sizes } from "../theme/scale";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import type { CardRowPosition } from "./cardRowPosition";

/** The corner of a Material segmented row that meets another row. */
const INNER_RADIUS = 4;
/** The gap between Material segments. */
const SEGMENT_GAP = 2;

export type CardRowProps = {
  position: CardRowPosition;
  /** Where the separator above the row starts, as in a ListGroup. */
  inset?: keyof Sizes["inset"];
  children: ReactNode;
};

/**
 * One row of a grouped card, for a virtualized list that cannot hand a
 * ListGroup all its rows at once: it draws the group's surface, corners and
 * separator for the part of the card it is. Stacked in order, the rows look
 * like one ListGroup.
 */
export function CardRow(props: r<CardRowProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const top = props.position === "first" || props.position === "only";
  const bottom = props.position === "last" || props.position === "only";
  const outer = theme.radius.card;
  const inner = ios ? 0 : INNER_RADIUS;
  return (
    <View
      style={[
        styles.clip,
        {
          backgroundColor: theme.colors.surface,
          marginTop: !ios && !top ? SEGMENT_GAP : 0,
        },
        cornerStyle(
          corners({
            topLeft: top ? outer : inner,
            topRight: top ? outer : inner,
            bottomRight: bottom ? outer : inner,
            bottomLeft: bottom ? outer : inner,
          }),
        ),
      ]}
    >
      {ios && !top && (
        <View
          {...HIDDEN}
          style={{
            position: "absolute",
            top: 0,
            left: theme.size.inset[props.inset ?? "none"],
            right: 0,
            height: StyleSheet.hairlineWidth,
            backgroundColor: theme.colors.separator,
          }}
        />
      )}
      {props.children}
    </View>
  );
}

const styles = StyleSheet.create({ clip: { overflow: "hidden" } });
