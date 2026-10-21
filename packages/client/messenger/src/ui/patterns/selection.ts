import type { Segment } from "../primitives/vocabulary";
import type { SelectedItem } from "./SelectedStrip";

/** A chat or person the list offers; items with the same `group` sit together under it (a letter). */
export type SelectableItem = SelectedItem & {
  subtitle?: string;
  group?: string;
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
