import { LinearProgressIndicator } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { ProgressView } from "@expo/ui/swift-ui";
import { progressViewStyle, tint } from "@expo/ui/swift-ui/modifiers";
import { View } from "react-native";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";
import { NativeHost } from "./NativeHost";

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

/**
 * A determinate bar: the system linear progress view on iOS, Material 3's
 * linear progress indicator on Android, in the tint. The bar is one element
 * for a screen reader, with the percentage; the native view draws it and is
 * not read on its own.
 */
export function ProgressBar(props: r<ProgressBarProps>) {
  const theme = useTheme();
  const percent = percentOf(props.value);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={props.layout}
    >
      <NativeHost matchContents={{ vertical: true }}>
        {theme.platform === "android" ? (
          <LinearProgressIndicator
            progress={percent / 100}
            color={theme.tokens.primary}
            trackColor={theme.tokens.muted}
            modifiers={[fillMaxWidth()]}
          />
        ) : (
          <ProgressView
            value={percent / 100}
            modifiers={[
              progressViewStyle("linear"),
              tint(theme.tokens.primary),
            ]}
          />
        )}
      </NativeHost>
    </View>
  );
}
