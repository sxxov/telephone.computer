import { Pressable, StyleSheet, View } from "react-native";
import type { IconName } from "../icons";
import { HIT_TARGET } from "../theme/scale";
import { useTheme } from "../theme/useTheme";
import { GlassSurface } from "./GlassSurface";
import { hitSlopFor } from "./hit";
import { Icon } from "./Icon";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The glyph beside a small button's label. */
const GLYPH = 14;
/** The visual height of the small pill; its touch area stays 44 pt. */
const PILL_HEIGHT = 32;

export type PillButtonProps = {
  label: string;
  onPress: () => void;
  icon?: IconName;
  /**
   * `pill`: a small capsule with a faint tint, for an action inside a row
   * ("+ Link"). `text`: a plain tint label, for a quiet action under content
   * ("Copy code", "Get a new code").
   */
  variant?: "pill" | "text";
  /** What a screen reader says, when it needs more than the label: "Link WhatsApp". */
  accessibilityLabel?: string;
  disabled?: boolean;
  layout?: Layout | undefined;
};

/** A small action: 15 pt semibold in the tint colour, with a 44 pt touch area. */
export function PillButton(props: r<PillButtonProps>) {
  const theme = useTheme();
  const pill = props.variant !== "text";
  const disabled = props.disabled === true;
  const height = pill ? PILL_HEIGHT : HIT_TARGET;
  const color = disabled ? "disabledLabel" : "tint";
  const body = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor({ height })}
      onPress={props.onPress}
      {...pressFeedback(theme, {
        ...styles.press,
        height,
        paddingHorizontal: pill ? theme.space.md : theme.space.xs,
        borderRadius: height / 2,
      })}
    >
      {props.icon !== undefined && (
        <Icon name={props.icon} size={GLYPH} color={color} />
      )}
      <Text role="callout" strong color={color} numberOfLines={1}>
        {props.label}
      </Text>
    </Pressable>
  );
  if (!pill) return <View style={props.layout}>{body}</View>;
  return (
    <GlassSurface
      tone="softTint"
      radius={height / 2}
      interactive
      layout={props.layout}
    >
      {body}
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  press: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
});
