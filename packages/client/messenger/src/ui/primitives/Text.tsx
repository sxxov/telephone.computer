import { useEffect, useState, type ReactNode } from "react";
import {
  Text as NativeTextView,
  useWindowDimensions,
  type TextLayoutEventData,
} from "react-native";
import {
  BALANCE_RETRY,
  balanceNeed,
  balanceWidth,
  evener,
  orphaned,
  tieLast,
  tieNumbers,
  tieVerdict,
  type SetLine,
} from "../../lib/tie";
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
  /** The text is set no wider than this: the balance pass's narrower measure. */
  maxWidth?: number;
  /**
   * The text is laid out but not painted: its balance pass has not settled, so what it would show is a layout
   * that is about to change (OWN-6, T13: a text is never painted twice).
   */
  hidden?: boolean;
  onTextLayout?: (event: r<{ nativeEvent: TextLayoutEventData }>) => void;
};

/** A line through the words, on both platforms. */
const STRUCK = { textDecorationLine: "line-through" } as const;

/** A text that is laid out but not painted yet. */
const HIDDEN_TEXT = { opacity: 0 } as const;

/** How long a text may stay unpainted waiting for its balance pass: it is drawn as it is after that, whatever the pass has not said. */
const BALANCE_PATIENCE_MS = 120;

/** The share of a type size one character takes at most, a wide word's average: a text this short for the window cannot wrap. */
const CHARACTER_WIDTH = 0.7;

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
        props.hidden === true && HIDDEN_TEXT,
        props.maxWidth !== undefined && { maxWidth: props.maxWidth },
        props.maxWidth !== undefined &&
          props.align === "center" && { alignSelf: "center" as const },
        placement,
      ]}
    >
      {props.words}
    </NativeTextView>
  );
}

/**
 * What a prose text's tie came to for one window width, text size and words:
 * dropped, being tried without, or kept after all. `seen` is the lines the
 * tied text was set in, so a report of those same lines, which a platform may
 * send again after the text is drawn without the tie, is not taken for the
 * lines of the text without it.
 */
type TieState = {
  key: string;
  mode: "plain" | "tryPlain" | "tied";
  seen: string;
};

/**
 * The balance pass (AD5-3), on both platforms: a text whose lines are uneven,
 * or that ends on a stub, is laid out again at the narrowest measure that keeps
 * its lines (`balanceWidth`) and keeps it if that is the better set (`evener`),
 * as `text-wrap: balance` does. A guess that came out with another line is
 * tried again a little wider, up to `BALANCE_TRIES` times. `base` and `seen` are
 * the lines it was uneven in and the last set it judged; `last` is whether the
 * last line counts in the judgement; `width` is null once the narrower measure
 * was not kept.
 */
type BalanceState = {
  key: string;
  phase: "trying" | "done";
  width: number | null;
  base: readonly SetLine[];
  seen: string;
  last: boolean;
  tries: number;
};

/** How often the balance pass sets a text again at a measure that came out with another line. */
const BALANCE_TRIES = 3;

type Lines = readonly SetLine[];

/** The tie's mode for these words and this window: "ask" until its lines have been read. */
function tieModeOf(
  state: r<TieState> | null,
  key: string,
): TieState["mode"] | "ask" {
  return state?.key === key ? state.mode : "ask";
}

/** The balance pass's state for these words and this window. */
function balanceFor(
  state: r<BalanceState> | null,
  key: string,
): r<BalanceState> | null {
  return state?.key === key ? state : null;
}

/** Whether the balance pass is over for these words and this window. */
function balanceDone(state: r<BalanceState> | null, key: string): boolean {
  return balanceFor(state, key)?.phase === "done";
}

/** The tie's next state from the lines just set, or null when it stays (the tie holds, or is settled). */
function nextTie(
  state: r<TieState> | null,
  key: string,
  lines: r<Lines>,
  pair: string,
): TieState | null {
  const sig = lines.map((line) => line.text).join("|");
  const mode = tieModeOf(state, key);
  if (mode === "tryPlain") {
    if (sig === state?.seen) return null;
    return { key, mode: orphaned(lines) ? "tied" : "plain", seen: sig };
  }
  const verdict = tieVerdict(lines, pair);
  if (verdict === "kept") return null;
  return { key, mode: verdict === "broken" ? "plain" : "tryPlain", seen: sig };
}

/**
 * A balance attempt that came out with another line than the text had: the
 * model weighed a word too light, so it is set again a little wider, up to
 * `BALANCE_TRIES` times; null when it should not be tried again.
 */
function retried(
  state: r<BalanceState>,
  lines: r<Lines>,
  sig: string,
): BalanceState | null {
  const wider = Math.ceil((state.width ?? 0) * BALANCE_RETRY);
  const widest = Math.max(...state.base.map((line) => line.width));
  const again =
    lines.length > state.base.length &&
    state.tries < BALANCE_TRIES &&
    wider < widest;
  return again
    ? { ...state, width: wider, tries: state.tries + 1, seen: sig }
    : null;
}

/** The balance pass's next state from the lines just set, or null when it stays. */
function nextBalance(
  state: r<BalanceState> | null,
  key: string,
  lines: r<Lines>,
  lastToo = false,
): BalanceState | null {
  const sig = lines.map((line) => line.text).join("|");
  if (state?.key === key && state.phase === "trying") {
    if (sig === state.seen) return null;
    if (evener(state.base, lines, state.last))
      return { ...state, phase: "done", seen: sig };
    return (
      retried(state, lines, sig) ?? {
        ...state,
        phase: "done",
        width: null,
        seen: sig,
      }
    );
  }
  if (state?.key === key) return null;
  const width = balanceWidth(lines, lastToo);
  const last = balanceNeed(lines, lastToo)?.lastCounts ?? lastToo;
  return width === null
    ? {
        key,
        phase: "done",
        width: null,
        base: lines,
        seen: sig,
        last,
        tries: 0,
      }
    : { key, phase: "trying", width, base: lines, seen: sig, last, tries: 1 };
}

/**
 * Whether a text stays unpainted for now (OWN-6, T13: nothing is painted twice): while its balance pass has not
 * settled, a text that may wrap is laid out but not painted, so the layout the platform first sets, which the pass is
 * about to narrow, is never on screen. A text too short for the window to wrap has nothing to balance and is drawn at
 * once. It waits `BALANCE_PATIENCE_MS` at most: a pass that does not report is not a reason to show no text.
 */
function useUnpainted(
  props: r<TextProps & { words: string }>,
  settled: boolean,
  key: string,
): { hidden: boolean; gaveUp: boolean } {
  const theme = useTheme();
  const window = useWindowDimensions();
  const size = theme.textStyle[props.textStyle].rn.fontSize * window.fontScale;
  const mayWrap = props.words.length * size * CHARACTER_WIDTH > window.width;
  const waiting = !settled && mayWrap;
  const [gaveUp, setGaveUp] = useState<string | null>(null);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setGaveUp(key), BALANCE_PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [waiting, key]);
  // A text that reached the cap keeps the lines it paints: the pass stops there, so nothing is set again after it was shown.
  const stopped = !settled && gaveUp === key;
  return { hidden: waiting && !stopped, gaveUp: stopped };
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
 * words it holds).
 */
function ProseText(props: r<TextProps & { words: string }>) {
  const window = useWindowDimensions();
  const key = `${window.fontScale}|${window.width}|${props.words}`;
  const [tie, setTie] = useState<TieState | null>(null);
  const [balance, setBalance] = useState<BalanceState | null>(null);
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
  const { hidden, gaveUp } = useUnpainted(props, !balancing, key);
  return (
    <Drawn
      {...props}
      words={drawnTied ? tied : props.words}
      {...(hidden ? { hidden } : {})}
      {...(width === null ? {} : { maxWidth: width })}
      {...((pending || balancing) && !gaveUp ? { onTextLayout } : {})}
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
  const [balance, setBalance] = useState<BalanceState | null>(null);
  const tied = tieLast(props.words);
  const balancing = !balanceDone(balance, key);
  const onTextLayout = (event: r<{ nativeEvent: TextLayoutEventData }>) => {
    const step = nextBalance(balance, key, event.nativeEvent.lines, true);
    if (step !== null) setBalance(step);
  };
  const width = balanceFor(balance, key)?.width ?? null;
  const { hidden, gaveUp } = useUnpainted(props, !balancing, key);
  return (
    <Drawn
      {...props}
      words={tied}
      {...(hidden ? { hidden } : {})}
      {...(width === null ? {} : { maxWidth: width })}
      {...(balancing && !gaveUp ? { onTextLayout } : {})}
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
