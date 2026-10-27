import type { Segment } from "../primitives/vocabulary";
import type { SelectedItem } from "./SelectedStrip";

/** A chat or person the list offers; items with the same `group` sit together under it (a letter). */
export type SelectableItem = SelectedItem & {
  /** The lighter part a person's name ends with ("~Ben" after a number); `name` is the whole, its title is the name less this. */
  note?: string;
  subtitle?: string;
  group?: string;
  /** Listed, but not pickable: its row is off (Forward lists the chat the message came from). */
  disabled?: boolean;
};

/** A line of the list: a group's header, or an item with its place in its group. */
export type Entry =
  | { kind: "header"; key: string; title: string }
  | { kind: "row"; key: string; item: SelectableItem; segment: Segment };

/** The picks after a press on `key`: a single choice replaces, a multiple one toggles up to `max`. */
export function nextPicks(
  selected: readonly string[],
  key: string,
  max: number | undefined,
): readonly string[] {
  if (max === 1) return [key];
  if (selected.includes(key))
    return selected.filter((one: string) => one !== key);
  if (max !== undefined && selected.length >= max) return selected;
  return [...selected, key];
}

/**
 * The list's lines: a header where the group changes, then each item as a
 * segment of its group, so a group is drawn as one rounded container.
 * Items with no group form one group with no header.
 */
export function entriesOf(items: readonly r<SelectableItem>[]): Entry[] {
  const entries: Entry[] = [];
  let start = 0;
  while (start < items.length) {
    const group = items[start]?.group;
    let end = start;
    while (end < items.length && items[end]?.group === group) end++;
    if (group !== undefined)
      entries.push({ kind: "header", key: `group:${group}`, title: group });
    for (let index = start; index < end; index++) {
      const item = items[index];
      if (item !== undefined)
        entries.push({
          kind: "row",
          key: item.key,
          item,
          segment: { index: index - start, count: end - start },
        });
    }
    start = end;
  }
  return entries;
}

/** Where the headers are, for Android's sticky letters. */
export function headerIndices(entries: readonly r<Entry>[]): number[] {
  return entries.flatMap((entry: r<Entry>, index: number) =>
    entry.kind === "header" ? [index] : [],
  );
}

/**
 * Where a letter of the A–Z index jumps: the first group header at or after
 * it, or the last one when none follows; "#" (names that start with anything
 * but a letter) is the last. Null with no headers.
 */
export function jumpIndex(
  entries: readonly r<Entry>[],
  letter: string,
): number | null {
  const headers = entries.flatMap((entry: r<Entry>, index: number) =>
    entry.kind === "header" ? [{ title: entry.title, index }] : [],
  );
  const last = headers.at(-1);
  if (last === undefined) return null;
  if (letter === "#") return last.index;
  const found = headers.find(
    (header: r<{ title: string; index: number }>) =>
      header.title !== "#" && header.title >= letter,
  );
  return (found ?? last).index;
}

/** How far a list is scrolled, from 0 at its top to 1 at its end. */
export function scrolledShare(
  scroll: r<{
    contentOffset: { y: number };
    contentSize: { height: number };
    layoutMeasurement: { height: number };
  }>,
): number {
  const room = scroll.contentSize.height - scroll.layoutMeasurement.height;
  return room <= 0
    ? 0
    : Math.min(1, Math.max(0, scroll.contentOffset.y / room));
}

/** The entry at a share of the list's length. */
export function shareIndex(
  entries: readonly r<Entry>[],
  share: number,
): number {
  return Math.round(
    Math.min(1, Math.max(0, share)) * Math.max(0, entries.length - 1),
  );
}

/** The letter of the group the entry at a share of the list sits under, or null before any header. */
export function shareLetter(
  entries: readonly r<Entry>[],
  share: number,
): string | null {
  for (let index = shareIndex(entries, share); index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.kind === "header") return entry.title;
  }
  return null;
}
