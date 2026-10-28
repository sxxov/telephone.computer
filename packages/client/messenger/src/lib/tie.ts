import { clauseWidth, type ModelWord } from "./tieClause";

/** A no-break space: it joins the words either side of it on one line. */
const NO_BREAK = " ";

/** Every space in `words` as a no-break space: a link's or a name's words never part across two lines (AD0-97). */
export function tieWords(words: string): string {
  return words.replace(/ /g, NO_BREAK);
}

/**
 * The units of measure a number is tied to, in lower case: lengths and sizes
 * in a layout, the sizes of files, a time and its half of the day, weights and
 * volumes. A word that only counts things ("messages", "seats", "chats") is no
 * unit: a number may part from it, as in "10,000 / messages for your chat
 * history", where tying them made a third line with a short first one at the
 * largest text (AD5-8).
 */
const UNITS: ReadonlySet<string> = new Set([
  ...["dp", "pt", "px", "sp", "em", "mm", "cm", "km", "in", "ft", "m"],
  ...["kg", "g", "lb", "oz", "ml", "l", "b", "kb", "mb", "gb", "tb"],
  ...["ms", "s", "sec", "secs", "second", "seconds", "min", "mins"],
  ...["minute", "minutes", "h", "hr", "hrs", "hour", "hours"],
  ...["day", "days", "week", "weeks", "month", "months", "year", "years"],
  ...["am", "pm"],
]);

/**
 * Each number tied to the unit of measure after it (AD5-8): "the 48 dp field"
 * never breaks between "48" and "dp", nor "5:05 AM" between the time and its
 * half of the day, nor "20 MB" or "3 days". A number is a digit then a space
 * then a word; only a word in `UNITS` is tied, so "10,000 messages" and "3 of
 * 5" may part. Only for words that are drawn, never for words a person
 * selects and copies.
 */
export function tieNumbers(text: string): string {
  return text.replace(
    /(\d) (\p{L}+)/gu,
    (all: string, digit: string, word: string) =>
      UNITS.has(word.toLowerCase()) ? `${digit}${NO_BREAK}${word}` : all,
  );
}

/**
 * The last two words of a short text tied together, so a line that wraps
 * never leaves one word alone on its last line (AD1-10, widows and orphans).
 * A text of one word, or whose last two words are already tied, keeps its
 * last words as they are, so tying twice (a list ties its words, the text
 * then ties them again) never ties a third. For a person's own words, whose
 * numbers stay as they wrote them.
 */
export function tieLast(text: string): string {
  const at = text.lastIndexOf(" ");
  if (at <= 0 || text.lastIndexOf(NO_BREAK) > at) return text;
  return `${text.slice(0, at)}${NO_BREAK}${text.slice(at + 1)}`;
}

/** A short text's numbers tied to their units (`tieNumbers`) and then its last two words tied (`tieLast`), so a number and its unit are one word to the tail's tie. */
export function tieEnd(text: string): string {
  return tieLast(tieNumbers(text));
}

/** From this many words a line ties its last three, not two: its last line then holds a third of it at least ("21 of 5,000,000 / messages this month"). */
const LONG_LINE_WORDS = 6;

/**
 * Each line of a row's supporting text with its last words tied (AD0-66,
 * AD3-3): the last two, or the last three of a line of six words or more, so
 * a wrapped line never leaves "this month" or a time's "ago" alone on its
 * last line, where the system's own text (SwiftUI's and Compose's) does not
 * balance it. Lines are the text's own ("\n"); a line of three words or fewer
 * keeps its words, and numbers are tied to their units (`tieNumbers`).
 */
export function tieLines(text: string): string {
  return text
    .split("\n")
    .map((line: string) => {
      // A number and its unit count as one word, so the tie of the last words never chains onto them
      // ("21 of 5,000,000 messages this month" parts after "of", not inside the number).
      const words = tieNumbers(line).split(" ");
      if (words.length < 3) return words.join(" ");
      const tied = words.length >= LONG_LINE_WORDS ? 3 : 2;
      return `${words.slice(0, -tied).join(" ")} ${words.slice(-tied).join(NO_BREAK)}`;
    })
    .join("\n");
}

/** A word joiner: it forbids a line break between the characters either side of it and draws nothing. */
const JOIN = "\u2060";

/** Han, Hiragana, Katakana or Hangul: the scripts a line may break between any two characters of (by range: the engine's script properties are not relied on). */
const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/u;

/** A mark that ends a sentence or closes a quotation, kept with the letter before it. */
const ENDING = /[\p{P}\p{S}]/u;

/**
 * A message's words with their last characters joined when they end in
 * Chinese, Japanese or Korean: those scripts break between any two
 * characters, which left one character alone on a bubble's last line
 * ("明天的会议几点开 / 始?", AD1-10). The last three characters cannot part,
 * so the last line holds at least those. A text that does not end in them, or is too short to wrap
 * that way, is left as it is. Only for words that are drawn, never for words
 * a person selects and copies.
 */
export function tieEndChars(text: string): string {
  const chars = Array.from(text);
  if (chars.length < 6) return text;
  const last = chars.at(-1) ?? "";
  // The last letter: the final character, or the one before a mark that ends the sentence.
  const letter = (ENDING.test(last) ? chars.at(-2) : last) ?? "";
  if (!CJK.test(letter)) return text;
  return `${chars.slice(0, -3).join("")}${chars.slice(-3).join(JOIN)}`;
}

/** A text with its no-break spaces as plain ones. */
function plain(text: string): string {
  return text.replaceAll(NO_BREAK, " ");
}

/** One line of a text as the platform set it: its words and how wide they came out. */
export type SetLine = r<{ text: string; width: number }>;

/**
 * How wide the line before a tied pair must be, as a share of the widest line,
 * when the pair stands alone on the last line (AD5-3). The tie moves the pair
 * down whole, and the line it leaves ends where the words before the pair end:
 * "Could not / prepare suggestions." leaves a first line under half the width
 * of the second, a short line the eye reads as a gap. Above this share the line
 * before still reads as a line of the paragraph. A short line is still better
 * than a word alone, so a text that would end on one without the tie keeps it
 * (`Text`).
 */
const LINE_BEFORE_MIN = 0.6;

/** How a tied last pair came out in the lines the platform set. */
export type TieVerdict =
  /** Whole on the last line, and no short line before it (or nothing wrapped). */
  | "kept"
  /** Broken across lines: it did not fit the measure at all. */
  | "broken"
  /** Whole, but alone on the last line and the line before it left short. */
  | "short";

/**
 * How the tie on a text's last words came out in the lines the platform set
 * for it (AD5-3): the pair `pair` (the text's last two words, joined by their
 * no-break space) stands whole on the last line, and when it stands alone
 * there the line before it is not left short (`LINE_BEFORE_MIN`). A pair that
 * did not fit the measure breaks anyway, after the words before it have been
 * pushed off their line, and leaves the one-word lines the tie exists to
 * prevent; a text that did not wrap has nothing to tie.
 */
export function tieVerdict(
  lines: readonly SetLine[],
  pair: string,
): TieVerdict {
  const last = lines.at(-1);
  const before = lines.at(-2);
  if (last === undefined || before === undefined) return "kept";
  // The platform may report a no-break space as a plain one: both are read alike.
  const shown = plain(last.text).trimEnd();
  const whole = plain(pair);
  if (!shown.endsWith(whole)) return "broken";
  if (shown.length > whole.length) return "kept";
  const widest = lines.reduce(
    (most: number, line: SetLine) => Math.max(most, line.width),
    0,
  );
  return before.width >= widest * LINE_BEFORE_MIN ? "kept" : "short";
}

/** How wide, as a share of the widest line, a last line of one word may be before it is no runt: "suggestions." at 70 % of "Could not prepare" reads as a line, "esok?" at a quarter does not. */
const RUNT = 0.5;

/** Whether a wrapped text ends on a word alone that is short: the orphan a tie exists to prevent. */
export function orphaned(lines: readonly SetLine[]): boolean {
  const last = lines.at(-1);
  if (last === undefined || lines.length < 2) return false;
  return (
    !/[ \u00a0]/.test(last.text.trim()) && last.width < widestOf(lines) * RUNT
  );
}

/** The shortest line of a text but its last (all of them with `lastToo`), or null when there is none. */
function shortestBeforeLast(
  lines: readonly SetLine[],
  lastToo = false,
): number | null {
  const before = lastToo ? lines : lines.slice(0, -1);
  return before.length === 0
    ? null
    : before.reduce(
        (least: number, line: SetLine) => Math.min(least, line.width),
        Infinity,
      );
}

/** The widest line of a text. */
function widestOf(lines: readonly SetLine[]): number {
  return lines.reduce(
    (most: number, line: SetLine) => Math.max(most, line.width),
    0,
  );
}

/**
 * How much wider than the model's narrowest width a balanced text is set: room
 * for the model's error, since it weighs every word by its characters. Too
 * narrow shows as an extra line (`evener` says so, and `Text` tries a little
 * wider); too wide only leaves the lines less even than they could be.
 */
const BALANCE_ROOM = 1.03;

/** A last line under this share of the widest, in a text of `STUB_LINES` lines, is a stub that triggers the balance pass (AD5-3): half, as the orphan rule, so sibling bullets of 41 % and 43 % set as the one of 22 % does. */
const LAST_STUB = 0.5;

/**
 * A start-aligned text of exactly this many lines has its last line judged: a
 * stub there reads as broken ("1,000,000 AI-memorised messages / a month"). A
 * longer text keeps the measure its other lines fill: narrowing the whole block
 * for its last line made paragraphs in one style end at different right edges.
 */
const STUB_LINES = 2;

/**
 * Whether a text's lines need the balance pass (AD5-3), and whether the last
 * line counts when the result is judged. Uneven lines (one but the last under
 * `LINE_BEFORE_MIN` of the widest, in three lines or more, as in "Jom makan
 * tengah / hari lepas / mesyuarat esok?"), and a two-line text that ends on a
 * stub (under `LAST_STUB`, half: "1,000,000 AI-memorised messages / a month") are
 * balanced, the stub's last line counted. A heading or
 * centred words (`lastToo`) are judged on every line from two, since a stub
 * under full lines reads as broken when centred. Null for a text that is even.
 */
export function balanceNeed(
  lines: readonly SetLine[],
  lastToo = false,
): { lastCounts: boolean } | null {
  const widest = widestOf(lines);
  const shortest = shortestBeforeLast(lines, lastToo);
  const last = lines.at(-1);
  const stub =
    !lastToo &&
    last !== undefined &&
    lines.length === STUB_LINES &&
    last.width < widest * LAST_STUB;
  const uneven =
    lines.length >= (lastToo ? 2 : 3) &&
    shortest !== null &&
    shortest < widest * LINE_BEFORE_MIN;
  return uneven || stub ? { lastCounts: lastToo || stub } : null;
}

/** How many lines the words come to when set greedily in `limit`. */
function linesAt(words: readonly ModelWord[], limit: number): number {
  let count = 1;
  let used = 0;
  for (const word of words) {
    if (used === 0) used = word.size;
    else if (used + word.gap + word.size <= limit) used += word.gap + word.size;
    else {
      count += 1;
      used = word.size;
    }
  }
  return count;
}

/**
 * The words of the lines the platform set, each as wide as its characters' share
 * of its own line's width: a line's words add up to the line's measured width,
 * and a word moved to another line keeps the width of the line it came from, which
 * is close to what the platform would draw (glyph widths differ by a few percent).
 */
function modelOf(lines: readonly SetLine[]): readonly ModelWord[] {
  return lines.flatMap((line) => {
    const chars = line.text.trim().length;
    const unit = chars === 0 ? 0 : line.width / chars;
    return line.text
      .split(/ +/)
      .filter((word) => word !== "")
      .map((word) => ({ text: word, size: word.length * unit, gap: unit }));
  });
}

/**
 * The narrowest width the lines' words can be set in without another line, as
 * CSS `text-wrap: balance` finds it (AD5-3): the words modelled (`modelOf`) and
 * wrapped greedily at a width searched down from the widest line to the longest
 * word. A guess the platform's own set decides on (`evener`). Null when the
 * words cannot be modelled (a hard break, one word), or when no narrower width
 * keeps the lines.
 */
function narrowestWidth(lines: readonly SetLine[]): number | null {
  // A hard break ends a paragraph: the words do not flow on from it, so the model would be wrong.
  if (lines.slice(0, -1).some((line) => /\n\s*$/.test(line.text))) return null;
  const words = modelOf(lines);
  if (words.length < 2) return null;
  const widest = widestOf(lines);
  let low = Math.max(...words.map((word) => word.size));
  let high = widest;
  if (linesAt(words, high) > lines.length) return null;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (linesAt(words, mid) <= lines.length) high = mid;
    else low = mid;
  }
  const width = Math.ceil(high * BALANCE_ROOM);
  // A two-line text prefers to break where a thought ends, when that costs little.
  const clause =
    lines.length === 2 ? clauseWidth(words, high, BALANCE_ROOM) : null;
  const chosen = clause !== null && clause < widest ? clause : width;
  return chosen < widest ? chosen : null;
}

/**
 * A narrower width to set a text at, when its lines need balancing
 * (`balanceNeed`): the narrowest that keeps its line count (`narrowestWidth`).
 * It is a guess, so the text is laid out at it and `evener` decides whether to
 * keep it. Null for a text that is even already, or that cannot be set
 * narrower.
 */
export function balanceWidth(
  lines: readonly SetLine[],
  lastToo = false,
): number | null {
  return balanceNeed(lines, lastToo) === null ? null : narrowestWidth(lines);
}

/** How much wider a balance attempt that came out with another line is tried again: the model weighed a word too light. */
export const BALANCE_RETRY = 1.06;

/**
 * Whether a text set at a narrower width (`after`) is better than it was
 * (`before`): no more lines, none of them but the last shorter than the
 * shortest was (the last as well when it counts, `lastCounts`), and no word
 * left alone on the last line that was not alone before.
 */
export function evener(
  before: readonly SetLine[],
  after: readonly SetLine[],
  lastCounts = false,
): boolean {
  const was = shortestBeforeLast(before, lastCounts);
  const now = shortestBeforeLast(after, lastCounts);
  return (
    after.length <= before.length &&
    (now === null || was === null || now >= was) &&
    !(orphaned(after) && !orphaned(before))
  );
}
