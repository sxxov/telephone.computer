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
 * Where the person is in a flow: one bar per step, full up to the current
 * one, and "Step 2 of 4" beside them. A screen reader hears one element,
 * "Step 2 of 4", never the bars.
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
      <View {...HIDDEN} style={{ flex: 1, flexDirection: "row", gap: 6 }}>
        {Array.from({ length: props.total }, (_, index: number) => (
          <ProgressBar
            key={index}
            label={`Step ${String(index + 1)}`}
            value={index < props.step ? 1 : 0}
            layout={{ flex: 1 }}
          />
        ))}
      </View>
      <Text role="caption" color="labelSecondary">
        {label}
      </Text>
    </View>
  );
}
