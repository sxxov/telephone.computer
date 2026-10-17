import { Pressable, StyleSheet, View } from "react-native";
import type { IconName } from "../icons";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { GlassSurface } from "./GlassSurface";
import { hitSlopFor } from "./hit";
import { Icon } from "./Icon";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The glyph beside a small button's label. */
const GLYPH = 14;
/** The visual height of the small pill; its touch area stays the platform minimum (44 pt, 48 dp). */
const PILL_HEIGHT = 32;
/** The filled button inside a field or row (Refine): 36 pt on iOS, Material's own height on Android. */
const FILLED_HEIGHT = 36;

export type PillButtonProps = {
  label: string;
  onPress: () => void;
  icon?: IconName;
  /**
   * `pill`: a small capsule with a faint tint, for an action inside a row
   * ("+ Link"). `text`: a plain tint label, for a quiet action under content
   * ("Copy code", "Get a new code"). `filled`: the same capsule in the full
   * tint, for the one action of a field or row ("Refine").
   */
  variant?: "pill" | "text" | "filled";
  /** What a screen reader says, when it needs more than the label: "Link WhatsApp". */
  accessibilityLabel?: string;
  disabled?: boolean;
  layout?: Layout | undefined;
};

function heightOf(
  theme: r<Theme>,
  variant: PillButtonProps["variant"],
): number {
  if (variant === "text") return theme.size.hit;
  if (variant !== "filled") return PILL_HEIGHT;
  return theme.platform === "ios" ? FILLED_HEIGHT : theme.size.button;
}

/** A small action: 15 pt semibold in the tint colour, with the platform minimum touch area (44 pt, 48 dp). */
export function PillButton(props: r<PillButtonProps>) {
  const theme = useTheme();
  const pill = props.variant !== "text";
  const filled = props.variant === "filled" && props.disabled !== true;
  const disabled = props.disabled === true;
  const height = heightOf(theme, props.variant);
  const color = disabled ? "disabledLabel" : filled ? "onTint" : "tint";
  const body = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor(theme, { height })}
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
      tone={filled ? "tint" : "softTint"}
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
