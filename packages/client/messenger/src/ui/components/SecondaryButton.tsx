import { Pressable, StyleSheet, View } from "react-native";
import { HIT_TARGET } from "../theme/scale";
import type { ColorRole } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { GlassSurface } from "./GlassSurface";
import { hitSlopFor } from "./hit";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { Text } from "./Text";

export type SecondaryButtonProps = {
  label: string;
  onPress: () => void;
  /**
   * `glass`: a capsule beside or above the primary action (a glass capsule on
   * iOS, a tonal button on Android). `text`: a plain text button.
   */
  variant?: "glass" | "text";
  destructive?: boolean;
  disabled?: boolean;
  layout?: Layout | undefined;
};

/** A quieter action than the primary one. */
export function SecondaryButton(props: r<SecondaryButtonProps>) {
  const theme = useTheme();
  const text = props.variant === "text";
  const disabled = props.disabled === true;
  const height = text ? HIT_TARGET : theme.size.button;
  const color: ColorRole = disabled
    ? "disabledLabel"
    : props.destructive === true
      ? "destructive"
      : text || theme.platform === "ios"
        ? "tint"
        : "onTonal";
  const body = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor({ height })}
      onPress={props.onPress}
      {...pressFeedback(theme, { ...styles.press, height })}
    >
      <Text role="headline" color={color} numberOfLines={1}>
        {props.label}
      </Text>
    </Pressable>
  );
  if (text) return <View style={props.layout}>{body}</View>;
  if (theme.platform === "android")
    return (
      <View
        style={[
          {
            backgroundColor: theme.colors.tonal,
            borderRadius: height / 2,
          },
          styles.clip,
          props.layout,
        ]}
      >
        {body}
      </View>
    );
  return (
    <GlassSurface radius={height / 2} interactive layout={props.layout}>
      {body}
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  press: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  clip: { overflow: "hidden" },
});
