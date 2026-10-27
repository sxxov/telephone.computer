/** A no-break space: it joins the words either side of it on one line. */
const NO_BREAK = " ";

/** Every space in `words` as a no-break space: a link's or a name's words never part across two lines (AD0-97). */
export function tieWords(words: string): string {
  return words.replace(/ /g, NO_BREAK);
}

/**
 * The last two words of a short text tied together, so a line that wraps
 * never leaves one word alone on its last line (AD1-10, widows and orphans).
 * A text of one word, or of two or more spaces already tied, is left as it is.
 */
export function tieEnd(text: string): string {
  const at = text.lastIndexOf(" ");
  if (at <= 0) return text;
  return `${text.slice(0, at)}${NO_BREAK}${text.slice(at + 1)}`;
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
