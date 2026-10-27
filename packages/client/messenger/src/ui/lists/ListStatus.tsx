import { View, useWindowDimensions } from "react-native";
import { TRY_AGAIN } from "../../lib";
import { Button } from "../controls/Button";
import { Spinner } from "../feedback/Spinner";
import { Text } from "../primitives/Text";
import { rowMetrics, sectionMetrics } from "../theme/rows";
import { useTheme } from "../theme/useTheme";

/**
 * What a list is doing at its end: reading, failed (with "Try again"),
 * empty, or holding more that scrolling reads (`more`: a button that reads
 * the next page, for assistive technology, which does not scroll to it).
 */
export type ListStatusProps =
  | { state: "loading" | "empty"; label: string }
  | { state: "failed"; label: string; onRetry: () => void }
  | { state: "more"; label: string; onMore: () => void };

/**
 * One line of a virtualised list's state in its rows' place (the list's
 * footer or its only row): a spinner with what it reads, what failed with
 * "Try again", or what an empty list says. It is a setting row's height, on
 * the same edge as the section headers above it (a hint under a left-aligned
 * label is left-aligned too, AD0-44), in the secondary tone; a whole page's
 * "nothing here" is an `EmptyState`.
 */
export function ListStatus(props: r<ListStatusProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const metrics = rowMetrics(
    theme,
    "setting",
    { lines: 1, leading: undefined },
    width,
  );
  const { textInset } = sectionMetrics(theme, width);
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        minHeight: metrics.minHeight,
        paddingHorizontal: textInset,
        paddingVertical: metrics.paddingV,
        alignItems: "flex-start",
        justifyContent: "center",
        gap: theme.layout.item,
      }}
    >
      {props.state === "more" ? (
        // Android's text button has side padding of its own, which would set its words off the edge the other states' words
        // start on; iOS draws the tertiary as a filled pill, whose edge is the one that lines up.
        <View
          style={{
            marginLeft: theme.platform === "android" ? -theme.spacing[3] : 0,
          }}
        >
          <Button
            label={props.label}
            onPress={props.onMore}
            emphasis="tertiary"
            size="small"
          />
        </View>
      ) : props.state === "loading" ? (
        <Spinner label={props.label} align="start" />
      ) : (
        <Text textStyle="supporting" tone="secondary">
          {props.label}
        </Text>
      )}
      {props.state === "failed" ? (
        <Button
          label={TRY_AGAIN}
          onPress={props.onRetry}
          emphasis="secondary"
          size="small"
        />
      ) : null}
    </View>
  );
}
