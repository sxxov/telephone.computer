import { View } from "react-native";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";

/** The bar's thickness. */
const THICKNESS = 6;

export type ProgressBarProps = {
  /** How far along, from 0 to 1; anything else is clamped. */
  value: number;
  /** What is progressing, spoken with the percentage: "WhatsApp import progress". */
  label: string;
  layout?: Layout | undefined;
};

/** A share of 0..1 as a whole percentage, clamped. */
export function percentOf(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 100);
}

/** A thin determinate bar: the tint colour over the quiet fill, fully rounded. */
export function ProgressBar(props: r<ProgressBarProps>) {
  const theme = useTheme();
  const percent = percentOf(props.value);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={[
        {
          height: THICKNESS,
          borderRadius: THICKNESS / 2,
          backgroundColor: theme.colors.fill,
          overflow: "hidden",
        },
        props.layout,
      ]}
    >
      <View
        style={{
          width: `${percent}%`,
          height: THICKNESS,
          borderRadius: THICKNESS / 2,
          backgroundColor: theme.colors.tint,
        }}
      />
    </View>
  );
}
