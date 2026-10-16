import { Children, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { corners, cornerStyle } from "../theme/radius";
import type { Sizes } from "../theme/scale";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Text } from "./Text";

/** The corner of a Material segmented list's inner rows. */
const INNER_RADIUS = 4;
/** The gap between Material list segments. */
const SEGMENT_GAP = 2;

export type ListGroupProps = {
  /** ListRow (or ToggleRow) elements. */
  children: ReactNode;
  /** Where iOS separators start: under the text, past what leads the row. */
  inset?: keyof Sizes["inset"];
  /** A caption under the group. */
  footer?: string;
};

/**
 * An inset grouped list. On iOS the rows share one rounded surface and are
 * divided by hairlines inset to the text, with no borders. On Android each row
 * is its own tonal segment, separated by spacing, with no dividers.
 */
export function ListGroup(props: r<ListGroupProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const rows = Children.toArray(props.children);
  const inset = theme.size.inset[props.inset ?? "none"];
  const last = rows.length - 1;
  const outer = theme.radius.card;
  return (
    <View>
      <View
        style={
          ios
            ? [
                styles.clip,
                {
                  borderRadius: outer,
                  backgroundColor: theme.colors.surface,
                },
              ]
            : { gap: SEGMENT_GAP }
        }
      >
        {rows.map((row: r<ReactNode>, index: number) => (
          <View
            key={index}
            style={
              ios
                ? undefined
                : [
                    styles.clip,
                    { backgroundColor: theme.colors.surface },
                    cornerStyle(
                      corners({
                        topLeft: index === 0 ? outer : INNER_RADIUS,
                        topRight: index === 0 ? outer : INNER_RADIUS,
                        bottomRight: index === last ? outer : INNER_RADIUS,
                        bottomLeft: index === last ? outer : INNER_RADIUS,
                      }),
                    ),
                  ]
            }
          >
            {ios && index > 0 && (
              <View
                {...HIDDEN}
                style={{
                  position: "absolute",
                  top: 0,
                  left: inset,
                  right: 0,
                  height: StyleSheet.hairlineWidth,
                  backgroundColor: theme.colors.separator,
                }}
              />
            )}
            {row}
          </View>
        ))}
      </View>
      {props.footer !== undefined && (
        <View
          style={{
            marginTop: theme.space.sm,
            marginHorizontal: ios ? theme.space.xs : theme.space.lg,
          }}
        >
          <Text role="caption" color="labelSecondary">
            {props.footer}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ clip: { overflow: "hidden" } });
