import { View } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import { useLayout } from "../primitives/layout";
import { Text } from "../primitives/Text";
import type { Layout } from "../primitives/vocabulary";
import { marks } from "../theme/marks";
import { useTheme } from "../theme/useTheme";
import { Bar } from "./bar";

export type StepProgressProps = {
  /** The step the person is on, from 1. */
  step: number;
  count: number;
  layout?: Layout;
};

/**
 * Where the person is in a flow, one look in every flow (FlowPage places it,
 * UL-16): "Step 2 of 4" over a bar filled to the step's share of the steps.
 * A screen reader hears one element, "Step 2 of 4", never the bar.
 */
export function StepProgress(props: r<StepProgressProps>) {
  const theme = useTheme();
  const placement = useLayout(props.layout);
  const label = `Step ${String(props.step)} of ${String(props.count)}`;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 1, max: props.count, now: props.step }}
      style={[{ gap: marks(theme).stepGap }, placement]}
    >
      <Text textStyle="caption" tone="secondary">
        {label}
      </Text>
      <View {...HIDDEN}>
        <Bar share={props.count > 0 ? props.step / props.count : 0} />
      </View>
    </View>
  );
}
