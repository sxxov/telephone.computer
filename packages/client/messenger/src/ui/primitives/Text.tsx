import { useEffect, useState, type ReactNode } from "react";
import {
  Text as NativeTextView,
  useWindowDimensions,
  type TextLayoutEventData,
} from "react-native";
import { tieLast, tieNumbers } from "../../lib/tie";
import {
  balanceDone,
  balanceFor,
  nextBalance,
  nextTie,
  recall,
  remember,
  tieModeOf,
  type BalanceState,
  type TieState,
} from "./balancePass";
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
  /**
   * The words are a person's message in a bubble (AD5-3): its own words, so no
   * number is tied to its unit, and only the last two are tied, only while the
   * pair fits the line with room to spare. A bubble shrinks to its words, so a
   * pair forced onto one line at a narrow measure breaks into one-word lines.
   */
  message?: boolean;
  /**
   * An element laid inline after the words, as the last word of the last line (a bubble's time slot): it wraps to a line of its own
   * when the last line has no room, as a word would. Only a message takes it.
   */
  tail?: ReactNode;
  /** The words, and any `LinkText` inside them. */
  children: ReactNode;
};

const ALIGN = { start: "left", center: "center", end: "right" } as const;

/** iOS: the system's label strategy; React Native's own is `none`, a plain greedy break. The last words are tied by `ProseText`. */
const LINE_BREAK_IOS = "standard";

/** Whether a style sets prose, a paragraph of running words, as against a heading or a label, a short run of them. */
function isProse(style: TypeStyleName): boolean {
  return nativeFont(style, "android").lineBreak === "paragraph";
}

/**
 * Android's line breaking, by what the text is (AD3-3, AD4-8). Balanced lines
 * (near-equal lengths) suit a short run of words: a heading, a label, centred
 * words. Prose fills its measure, each line as full as it can be, and only
 * avoids a short last line (`ProseText`), as iOS's does: balanced, a two-line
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
 * The words of a text that may be tied (AD3-3, AD4-8, AD5-3, AD5-8), or null
 * for words that may not: a snippet, words a person selects, a code, and words
 * with links or styled runs inside, which are left as they are.
 */
function plainWords(props: r<TextProps>): string | null {
  const { children } = props;
  const plain =
    typeof children === "string" &&
    props.lines === undefined &&
    props.selectable !== true &&
    props.mono !== true;
  return plain ? children : null;
}

/** A number is tied to its unit, except in a message, whose words are the person's own. */
function numbered(props: r<TextProps>, words: string): string {
  return props.message === true ? words : tieNumbers(words);
}

/** Whether a text is a heading or centred words: short and even, they keep their last two words whatever the lines come to (AD5-3). */
function fixedPair(props: r<TextProps>): boolean {
  return (
    props.align === "center" ||
    props.textStyle === "heading" ||
    props.textStyle === "screenTitle"
  );
}

/** What `Drawn` is given besides the text's own props: the words as drawn and the layout it reports. */
type DrawnProps = TextProps & {
  words: ReactNode;
  tail?: ReactNode;
  /** The text is set no wider than this: the balance pass's narrower measure. */
  maxWidth?: number;
  onTextLayout?: (event: r<{ nativeEvent: TextLayoutEventData }>) => void;
};

/** A line through the words, on both platforms. */
const STRUCK = { textDecorationLine: "line-through" } as const;

/** The text itself: React Native's text in the style's type, the tone's colour and the platform's line breaking. */
function Drawn(props: r<DrawnProps>) {
  const theme = useTheme();
  const { disabled } = useControlState();
  const placement = useLayout(props.layout);
  const style = theme.textStyle[props.textStyle];
  const { maxFontSizeMultiplier, ...type } = style.rn;
  // A change of the system's text size while the app runs does not lay a text out again on iOS (the view keeps its
  // old frame: descenders cut, lines of the old size), so each size is its own view, as at a cold start.
  const { fontScale } = useWindowDimensions();
  return (
    <NativeTextView
      key={fontScale}
      accessibilityRole={props.heading === true ? "header" : undefined}
      lineBreakStrategyIOS={LINE_BREAK_IOS}
      textBreakStrategy={androidBreak(props)}
      dynamicTypeRamp={style.ramp}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      numberOfLines={props.lines}
      selectable={props.selectable}
      onTextLayout={props.onTextLayout}
      style={[
        type,
        { color: toneColor(theme, props.tone, disabled) },
        props.strong === true && { fontWeight: style.strong },
        props.align !== undefined && { textAlign: ALIGN[props.align] },
        props.mono === true && { fontFamily: theme.font.mono },
        props.struck === true && STRUCK,
        props.maxWidth !== undefined && { maxWidth: props.maxWidth },
        props.maxWidth !== undefined &&
          props.align === "center" && { alignSelf: "center" as const },
        placement,
      ]}
    >
      {props.tail === undefined ? (
        props.words
      ) : (
        <>
          {props.words}
          {props.tail}
        </>
      )}
    </NativeTextView>
  );
}

/** What sets a text's lines besides its words and the window (`key`): the platform and the style, and so what a settled text is known by. */
function settledKeyOf(
  platform: string,
  props: r<TextProps>,
  key: string,
): string {
  const { textStyle, strong, align, message } = props;
  return `${platform}|${textStyle}|${strong === true}|${align ?? ""}|${message === true}|${key}`;
}

/**
 * The tie's and the balance pass's states for these words and this window: the text's own once it has read lines, and until
 * then what an earlier text with the same words, style and window came to (`recall`), so a text drawn again is set at its
 * balanced width in its first frame. Once its passes are over it is kept for the next.
 */
function usePasses(props: r<TextProps>, key: string) {
  const theme = useTheme();
  const memoKey = settledKeyOf(theme.platform, props, key);
  const known = recall(memoKey);
  const [ownTie, setTie] = useState<TieState | null>(null);
  const [ownBalance, setBalance] = useState<BalanceState | null>(null);
  const tie = ownTie?.key === key ? ownTie : (known?.tie ?? null);
  const balance =
    ownBalance?.key === key ? ownBalance : (known?.balance ?? null);
  useEffect(() => remember(memoKey, tie, balance), [memoKey, tie, balance]);
  return { tie, balance, setTie, setBalance };
}

/**
 * Plain prose with its last two words tied, so a line that wraps never leaves
 * one word alone on its last line, on either platform (iOS's own strategy
 * leaves "discarded." alone, AD3-3; Android's has no such strategy, AD4-8),
 * and its numbers tied to their units of measure (AD5-8). The tie is kept only
 * while it serves (`tieVerdict`, AD5-3): the text is first drawn tied, and when
 * the lines the platform set show the pair broken it is drawn again as the
 * platform sets it; when the pair is whole but left a short line before it,
 * the text is tried as the platform sets it, and the tie comes back if that
 * ends on a word alone (a short line is better than an orphan). Then uneven
 * lines, and a short text's stub of a last line, are balanced on both
 * platforms (`BalanceState`). A new window width or text size
 * asks again (the text's own width is no sign: a bubble's changes with the
 * words it holds). The text is painted in its first frame, as the platform
 * sets it, and set again when its passes ask: never hidden while they wait
 * (a message without its words is worse than a line that moves).
 */
function ProseText(props: r<TextProps & { words: string }>) {
  const window = useWindowDimensions();
  const key = `${window.fontScale}|${window.width}|${props.words}`;
  const { tie, balance, setTie, setBalance } = usePasses(props, key);
  const tied = tieLast(props.words);
  const mode = tieModeOf(tie, key);
  // Words with nothing to tie (one word, or no spaces: Chinese) have no pair to keep or drop.
  const pending =
    tied !== props.words && (mode === "ask" || mode === "tryPlain");
  const balancing = !balanceDone(balance, key);
  const onTextLayout = (event: r<{ nativeEvent: TextLayoutEventData }>) => {
    const { lines } = event.nativeEvent;
    const pair = tied.split(" ").at(-1) ?? "";
    const next = pending ? nextTie(tie, key, lines, pair) : null;
    if (next !== null) return setTie(next);
    // The tie settles first; a text whose tie holds (mode "ask") is balanced from the same lines.
    const step =
      balancing && (!pending || mode === "ask")
        ? nextBalance(balance, key, lines)
        : null;
    if (step !== null) setBalance(step);
  };
  const width = balanceFor(balance, key)?.width ?? null;
  const drawnTied = tied !== props.words && (mode === "ask" || mode === "tied");
  return (
    <Drawn
      {...props}
      words={drawnTied ? tied : props.words}
      {...(width === null ? {} : { maxWidth: width })}
      {...(pending || balancing ? { onTextLayout } : {})}
    />
  );
}

/**
 * A heading or centred words: their last two words tied whatever the lines
 * come to, and balanced (AD5-3): a last line that is a stub under full
 * ones reads as broken when centred. As the prose's balance pass, but the last
 * line counts, and a narrower centred text stays centred.
 */
function FixedText(props: r<TextProps & { words: string }>) {
  const window = useWindowDimensions();
  const key = `${window.fontScale}|${window.width}|${props.words}`;
  const { balance, setBalance } = usePasses(props, key);
  const tied = tieLast(props.words);
  const balancing = !balanceDone(balance, key);
  const onTextLayout = (event: r<{ nativeEvent: TextLayoutEventData }>) => {
    const step = nextBalance(balance, key, event.nativeEvent.lines, true);
    if (step !== null) setBalance(step);
  };
  const width = balanceFor(balance, key)?.width ?? null;
  return (
    <Drawn
      {...props}
      words={tied}
      {...(width === null ? {} : { maxWidth: width })}
      {...(balancing ? { onTextLayout } : {})}
    />
  );
}

/**
 * Text in a type style and a colour role, on both platforms. On iOS it grows
 * with Dynamic Type along its style's own ramp (Body text as Body does, a
 * large title as Large Title does), up to the style's cap; on Android it
 * grows with the font size in sp. Inside a disabled control it takes the one
 * disabled colour (DC-30). Prose breaks so that no word is left alone on its
 * last line; a heading, a label or centred words break balanced (AD3-3, AD4-8).
 */
export function Text(props: r<TextProps>) {
  // A message's words are set once, as the platform breaks them, with no tie or balance pass after the first layout: a bubble's text wrapped
  // greedily in its first frame, then again tied, then again balanced to a narrower measure while the page slid in, and a bubble is as wide
  // as its words (WhatsApp's wrap, N7).
  if (props.message === true)
    return <Drawn {...props} words={props.children} tail={props.tail} />;
  const plain = plainWords(props);
  if (plain === null) return <Drawn {...props} words={props.children} />;
  const words = numbered(props, plain);
  // No measure of the fit for these: a heading that ends on one word looks broken.
  if (fixedPair(props)) return <FixedText {...props} words={words} />;
  return isProse(props.textStyle) ? (
    <ProseText {...props} words={words} />
  ) : (
    <Drawn {...props} words={plain} />
  );
}
