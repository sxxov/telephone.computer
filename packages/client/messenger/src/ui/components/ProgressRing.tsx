import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { useTheme } from "../theme/useTheme";
import { Text } from "./Text";
import { percentOf } from "./ProgressBar";

/** The ring's diameter and the stroke's width. */
const SIZE = 120;
const STROKE = 10;

export type ProgressRingProps = {
  /** How far along, from 0 to 1; anything else is clamped. */
  value: number;
  /** The figure in the middle, 34 pt: "138". */
  figure: string;
  /** The line under it, 13 pt: "of 185 messages". */
  caption: string;
  /** What a screen reader says for the whole ring. */
  label: string;
};

/** A determinate ring with a figure and a caption inside. The ring draws no motion. */
export function ProgressRing(props: r<ProgressRingProps>) {
  const theme = useTheme();
  const radius = (SIZE - STROKE) / 2;
  const circumference = 2 * Math.PI * radius;
  const percent = percentOf(props.value);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={{
        width: SIZE,
        height: SIZE,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Svg width={SIZE} height={SIZE} style={{ position: "absolute" }}>
        <Circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={radius}
          stroke={theme.colors.fill}
          strokeWidth={STROKE}
          fill="none"
        />
        {percent > 0 && (
          <Circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={radius}
            stroke={theme.colors.tint}
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={`${String((circumference * percent) / 100)} ${String(circumference)}`}
            rotation={-90}
            origin={`${String(SIZE / 2)}, ${String(SIZE / 2)}`}
            fill="none"
          />
        )}
      </Svg>
      <Text role="largeTitle" center numberOfLines={1}>
        {props.figure}
      </Text>
      <Text role="caption" color="labelSecondary" center numberOfLines={1}>
        {props.caption}
      </Text>
    </View>
  );
}
