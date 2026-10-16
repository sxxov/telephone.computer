// The text-search tokenization of C105, shared with the device's message
// search (M1b, Go `searchtext`) through tests/fixtures/search-tokenization.json.
//
// An FTS5 index stores `indexText(text)` with the unicode61 tokenizer and
// `remove_diacritics 2`, which folds case and diacritics for English and
// Malay. unicode61 keeps a run of Chinese characters as one token, so each
// run is written instead as its single characters and overlapping
// two-character pairs: a one- or two-character Chinese query then finds its
// token in the index. A longer Chinese query matches every pair it contains,
// and the caller confirms the exact run on the matched rows with `instr()`.

/** The FTS5 tokenize option every C105 index uses. */
export const SEARCH_TOKENIZER = "unicode61 remove_diacritics 2";

// Maximal runs of Han script characters, and of everything else.
const RUNS = /\p{Script=Han}+|[^\p{Script=Han}]+/gu;
const HAN = /^\p{Script=Han}/u;
// A query word ends at white space or a control character, which the FTS5 expression must never carry.
const SEPARATORS = /[\p{White_Space}\p{Cc}]+/u;
// What unicode61 indexes by default: letters, numbers and private use characters.
const SEARCHABLE = /[\p{L}\p{N}\p{Co}]/u;

function runsOf(text: string): string[] {
  return text.match(RUNS) ?? [];
}

/** A run's overlapping two-character pairs, in order. */
function pairsOf(chars: readonly string[]): string[] {
  return chars.slice(1).map((char, index) => `${chars[index]!}${char}`);
}

/**
 * What the index stores for a text: the text with each run of Chinese
 * characters replaced by its single characters and then its pairs, joined to
 * each other and to the surrounding text by single spaces
 * (明天见 → 明 天 见 明天 天见). Text without Chinese is unchanged.
 */
export function indexText(text: string): string {
  return runsOf(text)
    .map((run) => {
      if (!HAN.test(run)) return run;
      const chars = [...run];
      return [...chars, ...pairsOf(chars)].join(" ");
    })
    .join(" ");
}

/** How one typed query searches an `indexText` index. */
export type SearchPlan = {
  /** An FTS5 expression of quoted terms joined by AND, without a column filter; empty when there is nothing to search for. */
  match: string;
  /** The Chinese runs of three or more characters; a row matches only if its text contains each of them. */
  confirm: string[];
};

function quoted(term: string): string {
  return `"${term.replaceAll('"', '""')}"`;
}

/**
 * Plans a typed query. Each word is split into Chinese runs and other text.
 * A Chinese run of one character matches its character and one of two its
 * pair; a longer run matches all its pairs and is confirmed. Other text is
 * one unicode61 phrase with prefix matching, so "kafe" finds "Kafé" and
 * "kafeteria". Every term must match; each is searched once.
 */
export function parseQuery(query: string): SearchPlan {
  const terms = new Set<string>();
  const confirm = new Set<string>();
  for (const word of query.split(SEPARATORS)) {
    for (const run of runsOf(word)) {
      const chars = [...run];
      if (!HAN.test(run)) {
        if (SEARCHABLE.test(run)) terms.add(`${quoted(run)}*`);
      } else if (chars.length < 3) terms.add(quoted(run));
      else {
        for (const pair of pairsOf(chars)) terms.add(quoted(pair));
        confirm.add(run);
      }
    }
  }
  return { match: [...terms].join(" AND "), confirm: [...confirm] };
}

/**
 * The FTS5 expression for a plan over `memory_fts`: its terms in the text
 * column, inside the given chats only, so the index yields only their rows;
 * `"all"` names no chat, for a search of the whole database.
 */
export function chatMatch(
  plan: r<SearchPlan>,
  chatKeys: readonly string[] | "all",
) {
  const body = `body : (${plan.match})`;
  return chatKeys === "all"
    ? body
    : `chat_key : (${chatKeys.map(quoted).join(" OR ")}) AND ${body}`;
}
