import type { ReactNode } from "react";
import { Text as NativeText } from "react-native";
import type { ColorRole } from "../theme/theme";
import { STRONG_WEIGHT, type TextRole } from "../theme/scale";
import { useTheme } from "../theme/useTheme";

export type TextProps = {
  role: TextRole;
  color?: ColorRole;
  /** A colour from the avatar tint table, for a person's name; it replaces `color`. */
  tint?: string | undefined;
  /** Semibold, for a role whose regular weight is too quiet. */
  strong?: boolean;
  strike?: boolean;
  center?: boolean;
  /** A fixed-width face, for a code the person reads out and types elsewhere. */
  mono?: boolean;
  numberOfLines?: number;
  /** A section or screen title, announced as a heading. */
  header?: boolean;
  children: ReactNode;
};

/** Text in one of the theme's roles and colours. */
export function Text(props: r<TextProps>) {
  const theme = useTheme();
  const { maxFontSizeMultiplier, ...type } = theme.type[props.role];
  return (
    <NativeText
      accessibilityRole={props.header === true ? "header" : undefined}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      numberOfLines={props.numberOfLines}
      style={[
        type,
        { color: props.tint ?? theme.colors[props.color ?? "label"] },
        props.strong === true && { fontWeight: STRONG_WEIGHT },
        props.strike === true && { textDecorationLine: "line-through" },
        props.center === true && { textAlign: "center" },
        props.mono === true && {
          fontFamily: theme.platform === "ios" ? "Menlo" : "monospace",
        },
      ]}
    >
      {props.children}
    </NativeText>
  );
}
