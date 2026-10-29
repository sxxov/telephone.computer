/** A row of the emoji list: a section's title, or a line of emoji. */
export type EmojiLine =
  | { kind: "title"; key: string; text: string }
  | { kind: "row"; key: string; emoji: readonly string[] };

/** The sections as the list's rows: each section's title, then its emoji in lines of `columns`, the last line short. */
export function emojiLines(
  sections: readonly r<{ title: string; emoji: string }>[],
  columns: number,
): readonly EmojiLine[] {
  return sections.flatMap((section: r<{ title: string; emoji: string }>) => {
    const emoji = section.emoji.split(" ");
    const rows: EmojiLine[] = [
      { kind: "title", key: `title-${section.title}`, text: section.title },
    ];
    for (let at = 0; at < emoji.length; at += columns)
      rows.push({
        kind: "row",
        key: `${section.title}-${String(at)}`,
        emoji: emoji.slice(at, at + columns),
      });
    return rows;
  });
}

/** The longest text taken as one emoji: the longest sequences (a family, a flag of a region) are about 25 code units. */
const LONGEST = 32;

/** Whether a code point can be part of an emoji: its symbols and pictographs, the joiner and selector that build sequences, the keycap and the tags of a region's flag. */
function inEmoji(point: number): boolean {
  return (
    point === 0xa9 ||
    point === 0xae ||
    point === 0x200d ||
    point === 0x20e3 ||
    point === 0xfe0f ||
    (point >= 0x203c && point <= 0x2bff) ||
    point === 0x3030 ||
    point === 0x303d ||
    point === 0x3297 ||
    point === 0x3299 ||
    (point >= 0x1f000 && point <= 0x1faff) ||
    (point >= 0xe0020 && point <= 0xe007f)
  );
}

/**
 * The emoji a field holds: its text without the spaces around it, when every
 * character is part of an emoji, and null for anything else (words, digits, an
 * empty field). The source keeps the reaction, so what is sent is what was typed.
 */
export function pastedEmoji(text: string): string | null {
  const emoji = text.trim();
  if (emoji === "" || emoji.length > LONGEST) return null;
  for (const symbol of emoji) {
    const point = symbol.codePointAt(0);
    if (point === undefined || !inEmoji(point)) return null;
  }
  return emoji;
}
