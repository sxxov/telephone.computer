import { View, useWindowDimensions } from "react-native";
import { TRY_AGAIN } from "../../lib";
import { Button } from "../controls/Button";
import { Spinner } from "../feedback/Spinner";
import { Text } from "../primitives/Text";
import { rowMetrics } from "../theme/rows";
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
 * "Try again", or what an empty list says. It is a setting row's height, in
 * the list's margins, centred, in the secondary tone; a whole page's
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
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        minHeight: metrics.minHeight,
        paddingHorizontal: metrics.paddingH,
        paddingVertical: metrics.paddingV,
        alignItems: "center",
        justifyContent: "center",
        gap: theme.layout.item,
      }}
    >
      {props.state === "more" ? (
        <Button
          label={props.label}
          onPress={props.onMore}
          emphasis="tertiary"
          size="small"
        />
      ) : props.state === "loading" ? (
        <Spinner label={props.label} />
      ) : (
        <Text textStyle="supporting" tone="secondary" align="center">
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
