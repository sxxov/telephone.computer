import type { Segment } from "../../ui/theme/expressive";
import { networkLabel } from "../chats/format";
import type { ChatListRow } from "../chats/merge";

/** A chat's title as the list shows it. */
export function chatTitle(row: r<ChatListRow>): string {
  return row.summary.title ?? row.summary.conversationId;
}

/**
 * What a row says under a chat's name: its source. The chat list does not say
 * whether a chat is a group yet (M13 adds the chat kind), so the type is not
 * named.
 */
export function chatSubtitle(row: r<ChatListRow>): string {
  return networkLabel(row.summary.network);
}

/** The letters of the index, top to bottom: A to Z, then # for any other start. */
/**
 * The room the A–Z index takes at the list's trailing edge (`LetterIndex` is 28 pt wide, 2 from the edge), so a
 * row's check mark or checkbox never sits under it (found on iOS in DR-02).
 */
export const INDEX_ROOM = 30;

/**
 * Android: the margin at the trailing edge of the chooser's content, so the
 * A–Z index has a gutter of its own beside the list groups, the search field
 * and Select All, 4 dp clear of them (ui.md 1.10: controls 8 dp apart, the
 * index keeping its own 4 dp inside).
 */
export const INDEX_GUTTER = INDEX_ROOM + 4;

export const INDEX_LETTERS: readonly string[] = [
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  "#",
];

/** The index letter a title sorts under: its first letter without accents, else "#". */
function sectionLetter(title: string): string {
  const first = title
    .trim()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .charAt(0)
    .toUpperCase();
  return /^[A-Z]$/u.test(first) ? first : "#";
}

/** The chats under one letter. */
export type ChooserSection = {
  letter: string;
  rows: readonly r<ChatListRow>[];
};

/** Whether a chat matches what was typed: its name or its source, in any case. */
function matches(row: r<ChatListRow>, query: string): boolean {
  if (query === "") return true;
  const needle = query.trim().toLowerCase();
  return `${chatTitle(row)} ${chatSubtitle(row)}`
    .toLowerCase()
    .includes(needle);
}

function byTitle(a: r<ChatListRow>, b: r<ChatListRow>): number {
  return chatTitle(a).localeCompare(chatTitle(b), undefined, {
    sensitivity: "base",
  });
}

/**
 * The chats that match the query, sorted by name and grouped under the letter
 * each starts with. Chats that start with anything but a letter come last,
 * under "#".
 */
export function chatSections(
  rows: readonly r<ChatListRow>[],
  query: string,
): readonly ChooserSection[] {
  const byLetter = new Map<string, r<ChatListRow>[]>();
  for (const row of rows.filter((one: r<ChatListRow>) => matches(one, query))) {
    const letter = sectionLetter(chatTitle(row));
    byLetter.set(letter, [...(byLetter.get(letter) ?? []), row]);
  }
  return INDEX_LETTERS.flatMap((letter: string) => {
    const group = byLetter.get(letter);
    return group === undefined
      ? []
      : [{ letter, rows: [...group].sort(byTitle) }];
  });
}

/** The chats that match the query, sorted by name, as one list without the letters. */
export function chatsByName(
  rows: readonly r<ChatListRow>[],
  query: string,
): readonly r<ChatListRow>[] {
  return chatSections(rows, query).flatMap(
    (section: r<ChooserSection>) => section.rows,
  );
}

/**
 * One item of the chooser's list: a letter, or a chat under it. The list is
 * flat so it can be virtualized row by row.
 */
export type ChooserItem =
  | { kind: "letter"; key: string; letter: string }
  | { kind: "row"; key: string; row: r<ChatListRow> };

/** The sections as a flat list: each letter, then its chats. */
export function chooserItems(
  sections: readonly r<ChooserSection>[],
): readonly ChooserItem[] {
  return sections.flatMap((section: r<ChooserSection>): ChooserItem[] => [
    { kind: "letter", key: `letter:${section.letter}`, letter: section.letter },
    ...section.rows.map((row: r<ChatListRow>): ChooserItem => ({
      kind: "row",
      key: `${row.summary.network}:${row.chatKey}`,
      row,
    })),
  ]);
}

/**
 * Where each chat sits in its letter's list group, for the segmented rows of
 * Android (M3 Expressive: the group's outside corners large, those between
 * segments small); null for a letter's header.
 */
export function rowSegments(
  items: readonly r<ChooserItem>[],
): readonly (Segment | null)[] {
  // Each letter's header is followed by its chats: number them in one pass, and give each its group's length once
  // the group ends.
  const segments: (Segment | null)[] = [];
  let group: Segment[] = [];
  const close = () => {
    for (const segment of group) segment.count = group.length;
    group = [];
  };
  for (const item of items) {
    if (item.kind === "letter") {
      close();
      segments.push(null);
    } else {
      const segment = { index: group.length, count: 0 };
      group.push(segment);
      segments.push(segment);
    }
  }
  close();
  return segments;
}

/** The places of the letters' headers in the flat list, which stick to the top on Android. */
export function letterIndices(items: readonly r<ChooserItem>[]): number[] {
  return items.flatMap((item: r<ChooserItem>, index: number) =>
    item.kind === "letter" ? [index] : [],
  );
}

/**
 * The item a letter of the index jumps to: the first letter at or after the
 * one tapped, or the last when none follows. "#" jumps to the last letter.
 * Null with no chats.
 */
export function jumpTarget(
  letter: string,
  items: readonly r<ChooserItem>[],
): number | null {
  const letters = items.flatMap((item: r<ChooserItem>, index: number) =>
    item.kind === "letter" ? [{ letter: item.letter, index }] : [],
  );
  const last = letters.at(-1);
  if (last === undefined) return null;
  if (letter === "#") return last.index;
  const found = letters.find(
    (one: r<{ letter: string; index: number }>) =>
      one.letter !== "#" && one.letter >= letter,
  );
  return (found ?? last).index;
}

/** What the strip of picks calls a chat: its first word, as short as the badge allows. */
export function shortName(row: r<ChatListRow>): string {
  const title = chatTitle(row).trim();
  return title.split(/\s+/u)[0] ?? title;
}
