import { chatNameParts, chatTitle, matchesQuery } from "../../lib/names";
import { networkLabel } from "../../lib/network";
import type { ChatListRow } from "../chats/merge";

/**
 * What a row says under a chat's name: its source. The chat list does not say
 * whether a chat is a group yet (M13 adds the chat kind), so the type is not
 * named.
 */
export function chatSubtitle(row: r<ChatListRow>): string {
  return networkLabel(row.summary.network);
}

/** The letters of the A–Z index, top to bottom: A to Z, then # for any other start. */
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
  return matchesQuery(query, chatTitle(row.summary), chatSubtitle(row));
}

function byTitle(a: r<ChatListRow>, b: r<ChatListRow>): number {
  return chatTitle(a.summary).localeCompare(chatTitle(b.summary), undefined, {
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
    const letter = sectionLetter(chatTitle(row.summary));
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

/** A chat as the picker lists it: its key, its name and source, and the letter it sits under. */
export type ChooserChat = {
  key: string;
  /** The whole name, for the monogram and the strip. */
  name: string;
  /** The lighter part a direct chat's name ends with ("~Ben" after the number), which its row sets in the secondary role (AD5-7). */
  note?: string;
  badge: ChatListRow["summary"]["network"];
  /** A group chat takes the group's shape on Android, as it does in Chats (AD5-7). */
  kind: "person" | "group";
  subtitle: string;
  group: string;
};

/** A chat as the picker draws it. */
export function chooserChat(row: r<ChatListRow>): ChooserChat {
  const name = chatTitle(row.summary);
  const { note } = chatNameParts(row.summary);
  return {
    key: row.chatKey,
    name,
    ...(note === undefined ? {} : { note }),
    badge: row.summary.network,
    kind: row.summary.kind === "group" ? "group" : "person",
    subtitle: chatSubtitle(row),
    group: sectionLetter(name),
  };
}

/** The sections as the picker's flat list: each letter's chats in order, each carrying its letter. */
export function chooserChats(
  sections: readonly r<ChooserSection>[],
): readonly ChooserChat[] {
  return sections.flatMap((section: r<ChooserSection>) =>
    section.rows.map(chooserChat),
  );
}

/**
 * The chat a press on the picker turned on or off: the one key in the new
 * picks and not the old, or in the old and not the new. Null if none.
 */
export function toggledKey(
  before: readonly string[],
  after: readonly string[],
): string | null {
  const old = new Set(before);
  const now = new Set(after);
  return (
    after.find((key: string) => !old.has(key)) ??
    before.find((key: string) => !now.has(key)) ??
    null
  );
}
