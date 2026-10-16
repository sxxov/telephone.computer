/** A run of a snippet, and whether it is text the query matched. */
export type SnippetPart = { readonly text: string; readonly match: boolean };

/** How much text before the first match is kept, so a match late in a long message still shows. */
const LEAD = 24;

/** The index ranges of every query word in the text, merged where they touch. */
function matchRanges(
  lower: string,
  terms: readonly string[],
): readonly (readonly [number, number])[] {
  const found: [number, number][] = [];
  for (const term of terms) {
    let at = lower.indexOf(term);
    while (at >= 0) {
      found.push([at, at + term.length]);
      at = lower.indexOf(term, at + term.length);
    }
  }
  found.sort(
    (a: readonly number[], b: readonly number[]) => (a[0] ?? 0) - (b[0] ?? 0),
  );
  const merged: [number, number][] = [];
  for (const range of found) {
    const last = merged.at(-1);
    if (last !== undefined && range[0] <= last[1])
      last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  return merged;
}

/**
 * A message's text as a one-line snippet with the query's words marked. The
 * snippet starts a little before the first match, with an ellipsis when it
 * cut text off. The phone's search ignores case and diacritics, so a match it
 * found by those rules may have no literal match here; the text then shows
 * unmarked.
 */
export function snippetParts(
  text: string,
  query: string,
): readonly SnippetPart[] {
  const flat = text.replace(/\s+/gu, " ").trim();
  const lower = flat.toLowerCase();
  const terms = [
    ...new Set(
      query
        .toLowerCase()
        .split(/\s+/u)
        .filter((t: string) => t !== ""),
    ),
  ];
  // Lower-casing can change a string's length; the offsets would then be wrong.
  const ranges = lower.length === flat.length ? matchRanges(lower, terms) : [];
  const first = ranges[0];
  if (first === undefined) return [{ text: flat, match: false }];
  // The snippet starts at a word where there is one, not in the middle of it.
  let start = Math.max(0, first[0] - LEAD);
  const space = flat.indexOf(" ", start);
  if (start > 0 && flat[start - 1] !== " " && space >= 0 && space < first[0])
    start = space + 1;
  const parts: SnippetPart[] = [];
  if (start > 0) parts.push({ text: "…", match: false });
  let cursor = start;
  for (const [from, to] of ranges) {
    if (from > cursor)
      parts.push({ text: flat.slice(cursor, from), match: false });
    parts.push({ text: flat.slice(from, to), match: true });
    cursor = to;
  }
  if (cursor < flat.length)
    parts.push({ text: flat.slice(cursor), match: false });
  return parts;
}
