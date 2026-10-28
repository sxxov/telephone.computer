/** A word of a wrapped text, as modelled: the word, how wide it is and how wide the space before it is. */
export type ModelWord = { text: string; size: number; gap: number };

/**
 * How much wider than the narrowest balance a two-line text may be set to break
 * after a sentence's end, a comma or a colon: "Could not read this chat. /
 * Try again." reads as two thoughts where "Could not read this / chat. Try
 * again." splits the first, and the cost is a few points of width.
 */
const CLAUSE_ROOM = 1.15;

/** A word that closes a clause: a sentence's end, a comma, a colon or a semicolon (after any closing quote). */
const CLAUSE_END = /[.,:;!?]["'”’)]*$/u;

/** The model's width of the words from `from` up to, not including, `to`, set on one line. */
function spanWidth(
  words: readonly ModelWord[],
  from: number,
  to: number,
): number {
  let width = 0;
  for (let at = from; at < to; at += 1)
    width += (words[at]?.size ?? 0) + (at > from ? (words[at]?.gap ?? 0) : 0);
  return width;
}

/**
 * The width that sets a two-line text with its break after a clause's end, when
 * that is within `CLAUSE_ROOM` of `narrowest` (the model's narrowest
 * balance); the narrowest such width wins. Only a width that makes the platform
 * break exactly there is offered: the first line must fill short of the next
 * word. Null when no break after a clause end comes within the room.
 */
export function clauseWidth(
  words: readonly ModelWord[],
  narrowest: number,
  room: number,
): number | null {
  let best: number | null = null;
  for (let at = 0; at < words.length - 1; at += 1) {
    if (!CLAUSE_END.test(words[at]?.text ?? "")) continue;
    const first = spanWidth(words, 0, at + 1);
    const second = spanWidth(words, at + 1, words.length);
    const widest = Math.max(first, second);
    const next = (words[at + 1]?.gap ?? 0) + (words[at + 1]?.size ?? 0);
    const set = Math.ceil(widest * room);
    if (widest > narrowest * CLAUSE_ROOM || set >= first + next) continue;
    if (best === null || set < best) best = set;
  }
  return best;
}
