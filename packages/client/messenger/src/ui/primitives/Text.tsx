import type { ReactNode } from "react";
import { Text as NativeTextView } from "react-native";
import type { TypeStyleName } from "../theme/typeStyles";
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

/** iOS: the system's label strategy (it pushes a short last line's word up); React Native's own is `none`, a plain greedy break. */
const LINE_BREAK_IOS = "standard";

/** Android: balanced lines (the paragraph's lines of near-equal length), where React Native's `highQuality` leaves a word alone on the last line. */
const LINE_BREAK_ANDROID = "balanced";

/** A line through the words, on both platforms. */
const STRUCK = { textDecorationLine: "line-through" } as const;

/**
 * Text in a type style and a colour role, on both platforms. On iOS it grows
 * with Dynamic Type along its style's own ramp (Body text as Body does, a
 * large title as Large Title does), up to the style's cap; on Android it
 * grows with the font size in sp. Inside a disabled control it takes the one
 * disabled colour (DC-30). Its lines break balanced, as the platform's own
 * labels do (AD3-3).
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
      // Lines of a paragraph break as the platform's own labels do: no word alone on the last line (AD3-3).
      lineBreakStrategyIOS={LINE_BREAK_IOS}
      textBreakStrategy={LINE_BREAK_ANDROID}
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
      {props.children}
    </NativeTextView>
  );
}
