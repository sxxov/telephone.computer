import type { ReactNode } from "react";
import { Text as NativeTextView } from "react-native";
import type { TypeStyleName } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import { useLayout } from "./layout";
import type { Layout } from "./vocabulary";

/** The colour roles text takes: `secondary` for supporting text, `tertiary` for decoration only. */
type TextTone =
  "default" | "secondary" | "tertiary" | "destructive" | "onAccent";

export type TextProps = {
  /**
   * The type style (ui-library.md §5.5): a name, never a size or a weight. It
   * is `textStyle`, not `style`, so the lint rule that bans `style` in
   * features (§9.2) never meets a legitimate use.
   */
  textStyle: TypeStyleName;
  tone?: TextTone;
  /** The style's heavier weight, never a different size: a person's or a chat's name. */
  strong?: boolean;
  align?: "start" | "center" | "end";
  /** At most this many lines, the last one cut short. */
  lines?: number;
  /** The person can long-press it to select and copy the text. */
  selectable?: boolean;
  /** A fixed-width face, for a code the person reads out and types elsewhere. */
  mono?: boolean;
  /** A section's or a page's title, announced as a heading. */
  heading?: boolean;
  layout?: Layout;
  /** The words, and any `LinkText` inside them. */
  children: ReactNode;
};

const ALIGN = { start: "left", center: "center", end: "right" } as const;

/** Text in a type style and a colour role (UL-10 fills in the rest of the primitive). */
export function Text(props: r<TextProps>) {
  const theme = useTheme();
  const placement = useLayout(props.layout);
  const style = theme.textStyle[props.textStyle];
  const { maxFontSizeMultiplier, ...type } = style.rn;
  const { text, status } = theme.color;
  const tone = props.tone ?? "default";
  const color =
    tone === "default"
      ? text.primary
      : tone === "destructive"
        ? status.destructive
        : text[tone];
  return (
    <NativeTextView
      accessibilityRole={props.heading === true ? "header" : undefined}
      dynamicTypeRamp={style.ramp}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      numberOfLines={props.lines}
      selectable={props.selectable}
      style={[
        type,
        { color },
        props.strong === true && { fontWeight: style.strong },
        props.align !== undefined && { textAlign: ALIGN[props.align] },
        props.mono === true && {
          fontFamily: theme.platform === "ios" ? "Menlo" : "monospace",
        },
        placement,
      ]}
    >
      {props.children}
    </NativeTextView>
  );
}
