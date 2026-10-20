import type { ReactNode } from "react";
import { Text as NativeText, type ColorValue } from "react-native";
import { STRONG_WEIGHT, type TextRole } from "../theme/scale";
import type { TokenName } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

export type TextProps = {
  role: TextRole;
  /** A design-system colour token. */
  color?: TokenName;
  /** A colour from the avatar tint table, for a person's name; it replaces `color`. */
  tint?: ColorValue | undefined;
  /** Semibold, for a role whose regular weight is too quiet. */
  strong?: boolean;
  strike?: boolean;
  center?: boolean;
  /** A fixed-width face, for a code the person reads out and types elsewhere. */
  mono?: boolean;
  numberOfLines?: number;
  /** The person can long-press it to select and copy the text, as in the system's own text. */
  selectable?: boolean;
  /** A section or screen title, announced as a heading. */
  header?: boolean;
  children: ReactNode;
};

/**
 * @deprecated Draw the kit's `Text` (src/ui primitives), which takes a type
 * style and a tone; this one stays until the screen cards move off it.
 *
 * Text in one of the theme's type roles and colour tokens.
 */
export function Text(props: r<TextProps>) {
  const theme = useTheme();
  const { maxFontSizeMultiplier, ...type } = theme.type[props.role];
  return (
    <NativeText
      accessibilityRole={props.header === true ? "header" : undefined}
      dynamicTypeRamp={theme.ramp[props.role]}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      numberOfLines={props.numberOfLines}
      selectable={props.selectable}
      style={[
        type,
        { color: props.tint ?? theme.tokens[props.color ?? "foreground"] },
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
