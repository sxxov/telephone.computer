import { View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import type { Layout } from "./layout";
import { ProgressBar } from "./ProgressBar";
import { Text } from "./Text";

export type StepProgressProps = {
  /** The step the person is on, counting from 1. */
  step: number;
  total: number;
  layout?: Layout | undefined;
};

/**
 * @deprecated Use the kit's `StepProgress` (`src/ui/feedback`, UL-15). Kept until the screen cards move its users.
 *
 * Where the person is in a flow: one native progress bar, filled to the
 * current step's share of the steps, and "Step 2 of 4" beside it. A screen
 * reader hears one element, "Step 2 of 4", never the bar.
 */
export function StepProgress(props: r<StepProgressProps>) {
  const theme = useTheme();
  const label = `Step ${String(props.step)} of ${String(props.total)}`;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 1, max: props.total, now: props.step }}
      style={[
        { flexDirection: "row", alignItems: "center", gap: theme.space.md },
        props.layout,
      ]}
    >
      <View {...HIDDEN} style={{ flex: 1 }}>
        <ProgressBar
          label={label}
          value={props.total > 0 ? props.step / props.total : 0}
        />
      </View>
      <Text role="caption" color="mutedForeground">
        {label}
      </Text>
    </View>
  );
}
