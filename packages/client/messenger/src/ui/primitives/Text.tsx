import type { ReactNode } from "react";
import { Text as NativeTextView } from "react-native";
import { tieEnd } from "../../lib/tie";
import { nativeFont, type TypeStyleName } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import { useLayout } from "./layout";
import { toneColor, useControlState, type Tone } from "./tone";
import type { Layout } from "./vocabulary";

export type TextProps = {
  /**
   * The type style (ui-library.md §5.5): a name, never a size or a weight. It
   * is `textStyle`, not `style`, so the lint rule that bans `style` in
   * features (§9.2) never meets a legitimate use.
   */
  textStyle: TypeStyleName;
  /** The colour role: `secondary` for supporting text, `tertiary` for decoration only. */
  tone?: Tone;
  /** The style's heavier weight, never a different size: a person's or a chat's name. */
  strong?: boolean;
  align?: "start" | "center" | "end";
  /** At most this many lines, the last one cut short. */
  lines?: number;
  /** The person can long-press it to select and copy the text. */
  selectable?: boolean;
  /** A fixed-width face, for a code the person reads out and types elsewhere. */
  mono?: boolean;
  /** Struck through: words that no longer hold, such as a memory a newer one replaced. */
  struck?: boolean;
  /** A section's or a page's title, announced as a heading. */
  heading?: boolean;
  layout?: Layout;
  /** The words, and any `LinkText` inside them. */
  children: ReactNode;
};

const ALIGN = { start: "left", center: "center", end: "right" } as const;

/** iOS: the system's label strategy; React Native's own is `none`, a plain greedy break. The last words are tied by `tiedEnd`. */
const LINE_BREAK_IOS = "standard";

/** Whether a style sets prose, a paragraph of running words, as against a heading or a label, a short run of them. */
function isProse(style: TypeStyleName): boolean {
  return nativeFont(style, "android").lineBreak === "paragraph";
}

/**
 * Android's line breaking, by what the text is (AD3-3, AD4-8). Balanced lines
 * (near-equal lengths) suit a short run of words: a heading, a label, centred
 * words. Prose fills its measure, each line as full as it can be, and only
 * avoids a short last line (`tiedEnd`), as iOS's does: balanced, a two-line
 * paragraph is cut to two half lines. A text cut to a few lines is a snippet
 * (a chat's preview, a title) and fills its first line, as Google Messages'
 * does: neither.
 */
function androidBreak(
  props: r<TextProps>,
): "simple" | "highQuality" | "balanced" {
  if (props.lines !== undefined) return "simple";
  return isProse(props.textStyle) && props.align !== "center"
    ? "highQuality"
    : "balanced";
}

/**
 * The words of a paragraph with their last two tied, so a line that wraps
 * never leaves one word alone on its last line, on either platform (iOS's own
 * strategy leaves "discarded." alone, AD3-3; Android's has no such strategy,
 * AD4-8). Only plain prose is tied: a snippet, words a person selects, a code
 * and words with links or styled runs inside are left as they are.
 */
function tiedEnd(props: r<TextProps>): ReactNode {
  const { children } = props;
  const plain =
    typeof children === "string" &&
    isProse(props.textStyle) &&
    props.lines === undefined &&
    props.selectable !== true &&
    props.mono !== true;
  return plain ? tieEnd(children) : children;
}

/** A line through the words, on both platforms. */
const STRUCK = { textDecorationLine: "line-through" } as const;

/**
 * Text in a type style and a colour role, on both platforms. On iOS it grows
 * with Dynamic Type along its style's own ramp (Body text as Body does, a
 * large title as Large Title does), up to the style's cap; on Android it
 * grows with the font size in sp. Inside a disabled control it takes the one
 * disabled colour (DC-30). Prose breaks so that no word is left alone on its
 * last line; a heading, a label or centred words break balanced (AD3-3, AD4-8).
 */
export function Text(props: r<TextProps>) {
  const theme = useTheme();
  const { disabled } = useControlState();
  const placement = useLayout(props.layout);
  const style = theme.textStyle[props.textStyle];
  const { maxFontSizeMultiplier, ...type } = style.rn;
  return (
    <NativeTextView
      accessibilityRole={props.heading === true ? "header" : undefined}
      lineBreakStrategyIOS={LINE_BREAK_IOS}
      textBreakStrategy={androidBreak(props)}
      dynamicTypeRamp={style.ramp}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      numberOfLines={props.lines}
      selectable={props.selectable}
      style={[
        type,
        { color: toneColor(theme, props.tone, disabled) },
        props.strong === true && { fontWeight: style.strong },
        props.align !== undefined && { textAlign: ALIGN[props.align] },
        props.mono === true && { fontFamily: theme.font.mono },
        props.struck === true && STRUCK,
        placement,
      ]}
    >
      {tiedEnd(props)}
    </NativeTextView>
  );
}
