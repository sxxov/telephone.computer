import { useEffect, useRef, useState } from "react";
import {
  PixelRatio,
  Text as NativeText,
  TextInput,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type TextInputProps,
  type TextLayoutEvent,
} from "react-native";
import { caretProps } from "./caret";
import { Text } from "../primitives/Text";
import { useLayout } from "../primitives/layout";
import type { Theme } from "../theme/theme";
import type { Layout } from "../primitives/vocabulary";
import { grow } from "../theme/glyph";
import { useTheme } from "../theme/useTheme";

export type MessageInputProps = {
  value: string;
  onChange: (value: string) => void;
  /** What an empty input says, and what a screen reader names it: "Message". */
  placeholder: string;
  /** Sends from the keyboard, where the platform offers it. */
  onSubmit?: () => void;
  disabled?: boolean;
  /**
   * A button follows the text in the same field (the composer's refine glyph): the text runs up to it, keeping
   * only a small gap, not the field's trailing inset (AD4-15). The field holds only its text (OWN-3): the composer
   * stops passing this, and this goes, when it removes its refine control (UL-65).
   */
  beforeAccessory?: boolean;
  /** The lines it shows when empty (1) and grows to before it scrolls (6). */
  lines?: { min?: number; max?: number };
  layout?: Layout;
};

const LINES = { min: 1, max: 6 } as const;

/**
 * The height of one line as the text view draws it (AD3-10): the style's line
 * height at the text size now on the device, which on Android follows the
 * system's font curve, not the scale (`grow`), and which Android rounds up to a
 * whole pixel per line. A view of a fraction of a line more or less than its
 * lines slices the first line it scrolls to.
 */
function lineAt(
  theme: r<Theme>,
  lineHeight: number,
  cap: number | undefined,
  fontScale: number,
): number {
  const drawn = grow(theme, lineHeight, cap ?? fontScale, fontScale);
  if (theme.platform !== "android") return drawn;
  const density = PixelRatio.get();
  return Math.ceil(drawn * density) / density;
}

/** The width of an average character as a share of the font size, for the rough count of lines before the words are read. */
const ROUGH_CHAR = 0.5;

/** The longest the field keeps whole-arrival words hidden while it reads how tall they need it to be. */
const HIDDEN_MS = 250;

/**
 * How many lines each text was last read to be, at this window's width and text size (`useLines`): a draft that is on the
 * screen again (a chat opened again) is as tall as it was, from its first frame, instead of a rough count that was a line
 * too many and then shrank (OWN-2, T13: the field and the history above it moved a line in the second frame). The newest
 * few only: a text read once is read again within the session or not at all.
 */
const READ_LINES = new Map<string, number>();
const READ_LINES_MAX = 24;

function rememberLines(key: string, lines: number): void {
  READ_LINES.delete(key);
  READ_LINES.set(key, lines);
  for (const oldest of READ_LINES.keys()) {
    if (READ_LINES.size <= READ_LINES_MAX) break;
    READ_LINES.delete(oldest);
  }
}

/** What was read of the field's text: for which words, the lines the text view says its content has, and the lines a hidden copy of the words measures. */
type LinesRead = { value: string; typed: number; probed: number };
const NO_READ: LinesRead = { value: "", typed: 0, probed: 0 };

/**
 * How many lines the field is: the most of what the text view says of its own content (`onContentSizeChange`, which
 * follows typing) and what a hidden copy of the words measures at the field's width (it is read on mount and on every
 * value, so a draft or a suggestion set before the field was laid out grows it at once, on every path, OWN-2). What
 * was read for these very words counts; what was read for words since replaced does not (a shrink after erasing left the
 * field as tall as before), and until the new words are read the field keeps the height it had.
 */
/**
 * How many lines the field is in its first frame for these words: what they were last read to be (`READ_LINES`), else a
 * rough count from their length and the window's width (the field's width is guessed from the window's). The composer's
 * layout takes its first-frame height from the same count (`fieldHeight`), so the field and the history above it are
 * laid out together in one commit and neither moves when the words are read.
 */
export function firstFrameLines(
  theme: r<Theme>,
  window: r<{ width: number; fontScale: number }>,
  value: string,
): number {
  const known = READ_LINES.get(readKey(window, value));
  if (known !== undefined) return known;
  return Math.ceil(
    (value.length *
      theme.textStyle.body.rn.fontSize *
      ROUGH_CHAR *
      window.fontScale) /
      Math.max(
        1,
        window.width -
          2 * theme.size.hit -
          4 * theme.spacing[4] -
          2 * theme.layout.item,
      ),
  );
}

const readKey = (
  window: r<{ width: number; fontScale: number }>,
  value: string,
) => `${String(window.width)}|${String(window.fontScale)}|${value}`;

/**
 * The height of the composer's row, one line of the field and (with more) the lines beyond it, at the text size now on
 * the device: the field's own height from `lines` (`lineAt`), and the touch target's room around it.
 */
export function fieldHeight(
  theme: r<Theme>,
  fontScale: number,
  lines: number,
  least: number,
): number {
  const { maxFontSizeMultiplier, lineHeight } = theme.textStyle.body.rn;
  const line = lineAt(theme, lineHeight, maxFontSizeMultiplier, fontScale);
  return least + (Math.min(LINES.max, Math.max(1, lines)) - 1) * line;
}

function useLines(
  value: string,
  range: r<{ min: number; max: number }>,
  own: r<{ current: string | null }>,
) {
  const theme = useTheme();
  const window = useWindowDimensions();
  const [read, setRead] = useState<LinesRead>(NO_READ);
  // Until the words are read, the field is as tall as `firstFrameLines` says: a draft that is there at the first frame is not one line that then grows, nor one line too many that then shrinks.
  const kept = useRef(firstFrameLines(theme, window, value));
  const known = readKey(window, value);
  const fresh = read.value === value;
  // Words that arrive whole after the field is there (a suggestion put in, a paste, a draft read late: more than a keystroke at once) are not drawn until the
  // field has the height they need, so no frame shows them clipped to the lines it had. Words it is mounted with are drawn at once, at the rough height.
  // Words the field itself sent up (`own`: a keyboard's burst of keys, a swipe-typed or auto-corrected word) are on the screen already, so they are never
  // held back: the field blanked while it was typed into (UL-71 S2, Android).
  const before = useRef(value);
  const whole = useRef<string | null>(null);
  if (before.current !== value) {
    if (
      Math.abs(value.length - before.current.length) > 1 &&
      own.current !== value
    )
      whole.current = value;
    before.current = value;
  }
  // Never for long: a field whose words were not read in a quarter of a second shows them as they are.
  const [late, setLate] = useState<string | null>(null);
  const hidden =
    whole.current === value && !fresh && value !== "" && late !== value;
  useEffect(() => {
    if (!hidden) return;
    const timer = setTimeout(() => setLate(value), HIDDEN_MS);
    return () => clearTimeout(timer);
  }, [hidden, value]);
  const wanted =
    value === ""
      ? range.min
      : fresh
        ? Math.max(read.typed, read.probed)
        : kept.current;
  const lines = Math.min(range.max, Math.max(range.min, wanted));
  kept.current = lines;
  if (fresh && value !== "") rememberLines(known, lines);
  const reading = (part: r<Partial<Pick<LinesRead, "typed" | "probed">>>) =>
    setRead((before: r<LinesRead>) => ({
      ...(before.value === value ? before : { ...NO_READ, value }),
      ...part,
    }));
  return { lines, reading, hidden };
}

/**
 * A field that takes nothing says why on one line, truncated, at the height of one line of the field (OWN-6): the
 * placeholder of a text view would wrap and make the row taller.
 */
function DisabledLine(
  props: r<{
    placeholder: string;
    height: number;
    padding: number;
    placement: r<ReturnType<typeof useLayout>>;
  }>,
) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={props.placeholder}
      style={[
        {
          paddingVertical: props.padding,
          minHeight: props.height,
          justifyContent: "center",
        },
        props.placement,
      ]}
    >
      <View
        style={{
          paddingLeft: theme.spacing[4],
          paddingRight: theme.spacing[3],
        }}
      >
        <Text textStyle="body" tone="tertiary" lines={1}>
          {props.placeholder}
        </Text>
      </View>
    </View>
  );
}

/**
 * The same words, in the same type, at the width the field's own text has, drawn hidden: what they come to is the
 * lines the field needs. It is read on mount and on every value, so a draft or a suggestion set before the field
 * was laid out grows it at once, which `onContentSizeChange` alone does not say (OWN-2).
 */
function LinesProbe(
  props: r<{ value: string; width: number; onLines: (lines: number) => void }>,
) {
  const theme = useTheme();
  const { maxFontSizeMultiplier, ...body } = theme.textStyle.body.rn;
  return (
    <NativeText
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      onTextLayout={(event: r<TextLayoutEvent>) =>
        props.onLines(event.nativeEvent.lines.length)
      }
      style={{
        ...body,
        position: "absolute",
        opacity: 0,
        left: 0,
        width: props.width,
      }}
    >
      {props.value}
    </NativeText>
  );
}

/** What the text view's style needs of the field around it. */
type InputStyleSpec = {
  lines: number;
  line: number;
  min: number;
  max: number;
  hidden: boolean;
  disabled: boolean;
  beforeAccessory: boolean;
};

/**
 * The text view's style: the body type in the primary role, its height, and the insets its text runs through.
 *
 * Android: the view is at least the lines read so far and as tall as its own text needs, up to `max`. A count read a line
 * short (the hidden copy breaks its lines with another strategy than the text view, and the view's own report can lag a
 * keystroke) left the view a line short of its text, scrolled to the caret with the first lines out of sight (UL-71 S2).
 * iOS keeps the exact height of the lines read.
 */
function inputStyle(theme: r<Theme>, spec: r<InputStyleSpec>) {
  const { maxFontSizeMultiplier: _scaled, ...body } = theme.textStyle.body.rn;
  const { line } = spec;
  return {
    ...body,
    color: spec.disabled ? theme.color.text.disabled : theme.color.text.primary,
    ...(theme.platform === "android"
      ? { minHeight: spec.lines * line }
      : { minHeight: spec.min * line, height: spec.lines * line }),
    maxHeight: spec.max * line,
    opacity: spec.hidden ? 0 : 1,
    paddingVertical: 0,
    // The field holds its text and its placeholder only (OWN-3, T18): they run to the trailing inset, 12 on both platforms.
    paddingLeft: theme.spacing[4],
    paddingRight: spec.beforeAccessory ? theme.spacing[1] : theme.spacing[3],
    textAlignVertical: "top",
  } as const;
}

/**
 * The growing multi-line input of the composer and Ask: the body style in the
 * primary role (it holds its text and nothing else: no icon or button inside it, OWN-3), at least a touch target tall (its first line in the middle),
 * growing with what is typed to `lines.max` lines and then scrolling, with the
 * caret in the accent. Its surface is its container's (the composer's glass or
 * tonal bar, the Ask sheet), so it draws none of its own.
 *
 * The touch target's padding is around the text view, not inside it: text
 * scrolls through the view's own insets, so with the padding inside, the line
 * before the first visible one showed half in it, sliced at the field's edge
 * (AD0-52). The view is exactly its lines tall, so every line shown is whole.
 */
export function MessageInput(props: r<MessageInputProps>) {
  const theme = useTheme();
  const [room, setRoom] = useState(0);
  const placement = useLayout(props.layout);
  const { maxFontSizeMultiplier, ...body } = theme.textStyle.body.rn;
  // The line as it is drawn at the text size now on the device, so the view is a whole number of lines tall at every size.
  const { fontScale } = useWindowDimensions();
  const line = lineAt(theme, body.lineHeight, maxFontSizeMultiplier, fontScale);
  const min = props.lines?.min ?? LINES.min;
  const max = Math.max(min, props.lines?.max ?? LINES.max);
  // One line sits in the middle of the touch target; more lines keep that padding.
  const padding = Math.max(0, (theme.size.hit - body.lineHeight) / 2);
  // The last words the field sent up itself: what it holds, not words that arrive from outside it.
  const own = useRef<string | null>(null);
  const { lines, reading, hidden } = useLines(props.value, { min, max }, own);
  const across = Math.max(0, room - theme.spacing[4] - theme.spacing[3]);
  if (props.disabled === true && props.value === "")
    return (
      <DisabledLine
        placeholder={props.placeholder}
        height={min * line + 2 * padding}
        padding={padding}
        placement={placement}
      />
    );
  return (
    <View
      style={[{ paddingVertical: padding }, placement]}
      onLayout={(event: r<LayoutChangeEvent>) =>
        setRoom(event.nativeEvent.layout.width)
      }
    >
      {across > 0 && props.value !== "" && (
        <LinesProbe
          value={props.value}
          width={across}
          onLines={(probed: number) => reading({ probed })}
        />
      )}
      <TextInput
        multiline
        accessibilityLabel={props.placeholder}
        placeholder={props.placeholder}
        placeholderTextColor={theme.color.text.secondary}
        onContentSizeChange={(
          event: r<
            Parameters<NonNullable<TextInputProps["onContentSizeChange"]>>[0]
          >,
        ) =>
          reading({
            typed: Math.round(event.nativeEvent.contentSize.height / line),
          })
        }
        {...caretProps(theme)}
        value={props.value}
        onChangeText={(text: string) => {
          own.current = text;
          props.onChange(text);
        }}
        editable={props.disabled !== true}
        {...(props.onSubmit === undefined
          ? {}
          : { onSubmitEditing: props.onSubmit, submitBehavior: "submit" })}
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        // A touch on the padding above or below reaches the field, as when it was inside.
        hitSlop={{ top: padding, bottom: padding }}
        style={inputStyle(theme, {
          lines,
          line,
          min,
          max,
          hidden,
          disabled: props.disabled === true,
          beforeAccessory: props.beforeAccessory === true,
        })}
      />
    </View>
  );
}
