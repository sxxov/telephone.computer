import { CircularProgressIndicator } from "@expo/ui/jetpack-compose";
import { size as composeSize } from "@expo/ui/jetpack-compose/modifiers";
import { Gauge } from "@expo/ui/swift-ui";
import { frame, gaugeStyle, tint } from "@expo/ui/swift-ui/modifiers";
import { View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { NativeHost } from "./NativeHost";
import { percentOf } from "./ProgressBar";
import { Text } from "./Text";

/** The ring's diameter and, on Android, the stroke's width. */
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

/**
 * A determinate ring with a figure and a caption inside: the system circular
 * gauge on iOS, Material 3's circular progress indicator on Android, in the
 * tint. The figure and caption are text over the native ring. The ring draws
 * no motion of its own.
 */
export function ProgressRing(props: r<ProgressRingProps>) {
  const theme = useTheme();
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
      <NativeHost
        layout={{ position: "absolute" }}
        size={{ width: SIZE, height: SIZE }}
      >
        {theme.platform === "android" ? (
          <CircularProgressIndicator
            progress={percent / 100}
            color={theme.tokens.primary}
            trackColor={theme.tokens.muted}
            strokeWidth={STROKE}
            modifiers={[composeSize(SIZE, SIZE)]}
          />
        ) : (
          <Gauge
            value={percent / 100}
            modifiers={[
              gaugeStyle("circularCapacity"),
              tint(theme.tokens.primary),
              frame({ width: SIZE, height: SIZE }),
            ]}
          />
        )}
      </NativeHost>
      <Text role="largeTitle" center numberOfLines={1}>
        {props.figure}
      </Text>
      <Text role="caption" color="labelSecondary" center numberOfLines={1}>
        {props.caption}
      </Text>
    </View>
  );
}
