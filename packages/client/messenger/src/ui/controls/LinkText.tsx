import { useContext, useState } from "react";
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
  /** What a screen reader says in place of the words: "Email aisha@example.com". */
  accessibilityLabel?: string;
  /** A long press on it starts what a long press on the text around it does (a bubble's options). */
  onLongPress?: () => void;
  /**
   * The colour: `accent` (the default), or `text`, the colour of the words
   * around it, underlined (inside prose only). A link in the user's own
   * bubble is `text`: an accent link would vanish on the accent fill.
   */
  tone?: "accent" | "text";
};

/** A link's look: the accent's colour, underlined, since the neutral accent alone does not set it apart (C135). */
function linkStyle(theme: r<Theme>, tone: LinkTextProps["tone"]) {
  return tone === "text"
    ? { textDecorationLine: "underline" as const }
    : {
        color: theme.color.accent.fill,
        textDecorationLine: "underline" as const,
      };
}

/** A link inside prose: a span of the text, with the pressed highlight behind its words while it is held. */
function ProseLink(props: r<LinkTextProps>) {
  const theme = useTheme();
  const [pressed, setPressed] = useState(false);
  return (
    <TextView
      accessibilityRole="link"
      {...(props.accessibilityLabel === undefined
        ? {}
        : { accessibilityLabel: props.accessibilityLabel })}
      {...(props.accessibilityHint === undefined
        ? {}
        : { accessibilityHint: props.accessibilityHint })}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[
        linkStyle(theme, props.tone),
        pressed && { backgroundColor: theme.color.state.pressed },
      ]}
    >
      {props.label}
    </TextView>
  );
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
  if (inProse) return <ProseLink {...props} />;
  const hint =
    props.accessibilityHint === undefined
      ? {}
      : { accessibilityHint: props.accessibilityHint };
  const { maxFontSizeMultiplier, ...type } = theme.textStyle.supporting.rn;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      {...hint}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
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
          linkStyle(theme, "accent"),
        ]}
      >
        {props.label}
      </TextView>
    </Pressable>
  );
}
