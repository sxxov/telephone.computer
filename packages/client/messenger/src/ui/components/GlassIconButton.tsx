import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { IconName } from "../icons";
import { useTheme } from "../theme/useTheme";
import { GlassSurface } from "./GlassSurface";
import { hitSlopFor } from "./hit";
import { ICON_SIZE, Icon } from "./Icon";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";

/** The glyph in a 32 pt button. */
const SMALL_ICON = 16;

export type GlassIconButtonProps = {
  /** What the button does; every icon-only button has one. */
  label: string;
  onPress: () => void;
  icon?: IconName;
  /** Content in place of the glyph, such as the person's avatar. */
  children?: ReactNode;
  size?: "regular" | "small";
  /**
   * `default`: glass on iOS, a tonal circle on Android. `plain`: glass on iOS,
   * no container on Android (a top bar's navigation icon).
   */
  tone?: "default" | "plain";
  disabled?: boolean;
  layout?: Layout | undefined;
};

/** A round icon button: 44 pt, or 32 pt with a 44 pt touch area (48 dp on Android). */
export function GlassIconButton(props: r<GlassIconButtonProps>) {
  const theme = useTheme();
  const small = props.size === "small";
  const diameter = small ? theme.size.iconButtonSmall : theme.size.iconButton;
  const disabled = props.disabled === true;
  const body = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor(theme, { width: diameter, height: diameter })}
      onPress={props.onPress}
      {...pressFeedback(theme, {
        ...styles.press,
        width: diameter,
        height: diameter,
        borderRadius: diameter / 2,
      })}
    >
      {props.children ?? (
        <Icon
          name={props.icon ?? "more"}
          size={small ? SMALL_ICON : ICON_SIZE}
          color={disabled ? "labelTertiary" : "label"}
        />
      )}
    </Pressable>
  );
  if (theme.platform === "android")
    return (
      <View
        style={[
          { borderRadius: diameter / 2 },
          props.tone === "plain"
            ? null
            : { backgroundColor: theme.colors.tonal },
          styles.clip,
          props.layout,
        ]}
      >
        {body}
      </View>
    );
  return (
    <GlassSurface radius={diameter / 2} interactive layout={props.layout}>
      {body}
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  press: { alignItems: "center", justifyContent: "center" },
  clip: { overflow: "hidden" },
});
