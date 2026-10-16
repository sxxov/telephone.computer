import type { ReactNode } from "react";
import { View } from "react-native";
import { withAlpha } from "../theme/color";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";
import { Text } from "./Text";

/** A chip is 24 pt high: a 13 pt line with 3 pt above and below. */
const CHIP_HEIGHT = 24;

export type ChipProps = {
  label: string;
  /** `tint` marks the person's own things ("Yours"); `neutral` is a quiet fill. */
  tone?: "tint" | "neutral";
  /** Semibold, for a chip that is a status ("Yours") rather than a fact. */
  strong?: boolean;
  /** A small mark before the label, such as a network badge. */
  leading?: ReactNode;
  /** What a screen reader says in place of the label. */
  accessibilityLabel?: string;
  layout?: Layout | undefined;
};

/**
 * A 24 pt capsule with a short label: an owner chip ("Yours", "Shared by
 * Mei") or a source chip (network badge, chat and date). The text is always
 * in the label or tint colour, never the secondary label on a tinted fill.
 */
export function Chip(props: r<ChipProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const tinted = props.tone === "tint";
  const fill = tinted
    ? ios
      ? withAlpha(theme.colors.tint, 0.12)
      : theme.colors.tintContainer
    : theme.colors.fill;
  const color = tinted ? (ios ? "tint" : "onTintContainer") : "label";
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      style={[
        {
          alignSelf: "flex-start",
          minHeight: CHIP_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm - 2,
          paddingLeft: props.leading === undefined ? theme.space.md - 2 : 4,
          paddingRight: theme.space.md - 2,
          borderRadius: CHIP_HEIGHT / 2,
          backgroundColor: fill,
        },
        props.layout,
      ]}
    >
      {props.leading}
      <Text
        role="caption"
        strong={props.strong === true}
        color={color}
        numberOfLines={1}
      >
        {props.label}
      </Text>
    </View>
  );
}
