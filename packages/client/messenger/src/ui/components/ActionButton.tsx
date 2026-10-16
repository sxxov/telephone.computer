import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import type { IconName } from "../icons";
import { useTheme } from "../theme/useTheme";
import { GlassSurface } from "./GlassSurface";
import { Icon } from "./Icon";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The round button, the glyph in it, and the width of the tile, label included. */
const DIAMETER = 56;
const GLYPH = 24;
const WIDTH = 80;

export type ActionButtonProps = {
  /** The name under the button; it is also what is spoken unless `accessibilityLabel` says more. */
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  icon?: IconName;
  /** Content in place of the glyph. */
  children?: ReactNode;
  disabled?: boolean;
  layout?: Layout | undefined;
};

/**
 * A round action with its name under it, for a row of a few actions such as
 * the chat settings' Search and Open in app: a 56 pt glass circle on iOS, a
 * tonal circle on Android. The whole tile takes the touch.
 */
export function ActionButton(props: r<ActionButtonProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  const face = (
    <View
      style={{
        width: DIAMETER,
        height: DIAMETER,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.children ?? (
        <Icon
          name={props.icon ?? "more"}
          size={GLYPH}
          color={disabled ? "labelTertiary" : "label"}
        />
      )}
    </View>
  );
  return (
    <View style={props.layout}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={props.onPress}
        {...pressFeedback(theme, {
          width: WIDTH,
          alignItems: "center",
          gap: theme.space.sm - 2,
        })}
      >
        {theme.platform === "ios" ? (
          <GlassSurface radius={DIAMETER / 2} interactive>
            {face}
          </GlassSurface>
        ) : (
          <View
            style={{
              borderRadius: DIAMETER / 2,
              backgroundColor: theme.colors.tonal,
            }}
          >
            {face}
          </View>
        )}
        <Text
          role="caption"
          strong
          color={disabled ? "disabledLabel" : "label"}
          center
        >
          {props.label}
        </Text>
      </Pressable>
    </View>
  );
}
