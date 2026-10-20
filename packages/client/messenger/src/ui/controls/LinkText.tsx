import { useContext } from "react";
import {
  Pressable,
  Text as TextView,
  unstable_TextAncestorContext as TextAncestor,
} from "react-native";
import { pressFeedback } from "../components/press";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

export type LinkTextProps = {
  label: string;
  onPress: () => void;
  /** What following it does, when the words do not say: "Opens in your browser". */
  accessibilityHint?: string;
};

/** A link's look: the accent's colour, underlined, since the neutral accent alone does not set it apart (C135). */
function linkStyle(theme: r<Theme>) {
  return {
    color: theme.color.accent.fill,
    textDecorationLine: "underline" as const,
  };
}

/**
 * A link. Inside a `Text` it is a span of that text, in its style: a link in
 * prose can be no taller than its line without covering the lines around it,
 * so its touch target is its words. On its own (a "Terms of Service" under a
 * plan, "Contact us"), it is a whole touch target (44 pt, 48 dp) high and at
 * least as wide, in the supporting style, with the platform's press feedback.
 */
export function LinkText(props: r<LinkTextProps>) {
  const theme = useTheme();
  const inProse = useContext(TextAncestor);
  const hint =
    props.accessibilityHint === undefined
      ? {}
      : { accessibilityHint: props.accessibilityHint };
  if (inProse)
    return (
      <TextView
        accessibilityRole="link"
        {...hint}
        onPress={props.onPress}
        style={linkStyle(theme)}
      >
        {props.label}
      </TextView>
    );
  const { maxFontSizeMultiplier, ...type } = theme.textStyle.supporting.rn;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={props.label}
      {...hint}
      onPress={props.onPress}
      {...pressFeedback(theme, {
        minHeight: theme.size.hit,
        minWidth: theme.size.hit,
        justifyContent: "center",
        alignItems: "center",
      })}
    >
      <TextView
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        dynamicTypeRamp={theme.textStyle.supporting.ramp}
        style={[
          type,
          { fontWeight: theme.textStyle.supporting.strong },
          linkStyle(theme),
        ]}
      >
        {props.label}
      </TextView>
    </Pressable>
  );
}
