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
