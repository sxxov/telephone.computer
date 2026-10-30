import { useEffect, useRef, useState } from "react";
import { PixelRatio, useWindowDimensions } from "react-native";
import type { Theme } from "../theme/theme";
import { grow } from "../theme/glyph";
import { useTheme } from "../theme/useTheme";

export const LINES = { min: 1, max: 6 } as const;

/**
 * The height of one line as the text view draws it (AD3-10): the style's line
 * height at the text size now on the device, which on Android follows the
 * system's font curve, not the scale (`grow`), and which Android rounds up to a
 * whole pixel per line. A view of a fraction of a line more or less than its
 * lines slices the first line it scrolls to.
 */
export function lineAt(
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

/** The room above the first line and below the last of a field one touch target tall: one line sits in the middle, more lines keep it. */
export function fieldPadding(theme: r<Theme>): number {
  const { lineHeight } = theme.textStyle.body.rn;
  const touch = theme.size.hit;
  return Math.max(0, (touch - lineHeight) / 2);
}

/** The width of an average character as a share of the font size, for the rough count of lines before the words are read. */
const ROUGH_CHAR = 0.45;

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

/**
 * How many lines a text was read to be, at a window's width and text size: kept with the draft, so a draft that opens after a cold start
 * is as tall as it was left in its first frame, where its lines would be read only once its text view has measured them (a field that
 * opened a line short dropped 22 pt as the page landed).
 */
export type DraftLines = {
  text: string;
  width: number;
  fontScale: number;
  count: number;
};

/** Takes in a line count kept with a draft, so the field's first frame for those words is its true height. */
export function seedLines(read: r<DraftLines> | undefined): void {
  if (read !== undefined) rememberLines(readKey(read, read.text), read.count);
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
  if (value === "") return 0;
  const width = Math.max(
    1,
    window.width -
      2 * theme.size.hit -
      4 * theme.spacing[4] -
      2 * theme.layout.item,
  );
  const capacity = Math.max(
    1,
    Math.floor(
      width /
        (theme.textStyle.body.rn.fontSize * ROUGH_CHAR * window.fontScale),
    ),
  );
  return roughLines(value, capacity);
}

/**
 * How many lines `value` wraps to when a line holds `capacity` average characters: the words laid out one after another as the field
 * breaks them (a word that does not fit starts the next line), not the length divided by the width, which rounds a text that just
 * passes a line up a whole line and opened a two-line draft three lines tall (it shrank when it was read).
 */
function roughLines(value: string, capacity: number): number {
  let lines = 0;
  for (const paragraph of value.split("\n")) {
    let used = 0;
    let count = 1;
    for (const word of paragraph.split(" ")) {
      const next = used === 0 ? word.length : used + 1 + word.length;
      if (used > 0 && next > capacity) {
        count += 1;
        used = word.length;
      } else used = next;
      // A word longer than a line is broken across lines.
      while (used > capacity) {
        count += 1;
        used -= capacity;
      }
    }
    lines += count;
  }
  return lines;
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

export function useLines(
  value: string,
  range: r<{ min: number; max: number }>,
  own: r<{ current: string | null }>,
  onRead?: (read: r<DraftLines>) => void,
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
  // A multi-line draft's line count, once read, is told for the draft to keep (a one-line draft's is what an unknown count falls back to).
  const counted = fresh && value !== "" && lines >= 2 ? lines : 0;
  useEffect(() => {
    if (counted > 0)
      onRead?.({
        text: value,
        width: window.width,
        fontScale: window.fontScale,
        count: counted,
      });
  }, [counted, value, window.width, window.fontScale]);
  const reading = (part: r<Partial<Pick<LinesRead, "typed" | "probed">>>) =>
    setRead((before: r<LinesRead>) => ({
      ...(before.value === value ? before : { ...NO_READ, value }),
      ...part,
    }));
  return { lines, reading, hidden };
}
