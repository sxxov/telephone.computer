import { View } from "react-native";
import { useLayout } from "../primitives/layout";
import type { Layout } from "../primitives/vocabulary";
import { Bar } from "./bar";

export type ProgressProps = {
  /** How much is done, from 0 to 1; null while it cannot be told. */
  value: number | null;
  /** What is in progress, for a screen reader: "Reading your chats". */
  accessibilityLabel: string;
  layout?: Layout;
};

/** A share of 0..1, clamped, as a whole percentage. */
function percentOf(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 100);
}

/**
 * A linear progress bar, determinate for a number and indeterminate for null.
 * One element for a screen reader: the label with the percentage, or busy
 * while it cannot be told.
 */
export function Progress(props: r<ProgressProps>) {
  const placement = useLayout(props.layout);
  const percent = props.value === null ? null : percentOf(props.value);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.accessibilityLabel}
      {...(percent === null
        ? { accessibilityState: { busy: true } }
        : { accessibilityValue: { min: 0, max: 100, now: percent } })}
      style={placement}
    >
      <Bar share={percent === null ? null : percent / 100} />
    </View>
  );
}
