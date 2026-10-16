import { Pressable, StyleSheet, View } from "react-native";
import { withAlpha } from "../theme/color";
import type { ColorRole } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { GlassSurface } from "./GlassSurface";
import { hitSlopFor } from "./hit";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { Text } from "./Text";

export type PrimaryButtonProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  layout?: Layout | undefined;
};

/** The label's side padding inside the capsule. */
const SIDE = 24;

/**
 * The screen's main action: a prominent tinted glass capsule on iOS 26, a
 * Material 3 filled button on Android. Both are fully rounded and carry the
 * label in white.
 */
export function PrimaryButton(props: r<PrimaryButtonProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  const height = theme.size.button;
  const labelColor: ColorRole = disabled ? "disabledLabel" : "onTint";
  const body = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor({ height })}
      onPress={props.onPress}
      {...pressFeedback(
        theme,
        { ...styles.press, height },
        withAlpha(theme.colors.onTint, 0.16),
      )}
    >
      <Text role="headline" color={labelColor} numberOfLines={1}>
        {props.label}
      </Text>
    </Pressable>
  );
  const radius = height / 2;
  if (disabled && !theme.glass)
    return (
      <View
        style={[
          { backgroundColor: theme.colors.disabledFill, borderRadius: radius },
          styles.clip,
          props.layout,
        ]}
      >
        {body}
      </View>
    );
  return (
    <GlassSurface
      tone={disabled ? "control" : "tint"}
      radius={radius}
      interactive={!disabled}
      layout={props.layout}
    >
      {body}
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  press: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: SIDE,
  },
  clip: { overflow: "hidden" },
});
