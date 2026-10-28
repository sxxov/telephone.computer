/**
 * A count in words. The number is grouped the same way on every device and in
 * every locale, because the app's English text reads the same everywhere.
 */

/** A count with thousands separators ("18,000"). */
export function grouped(count: number): string {
  return String(count).replace(/\B(?=(\d{3})+(?!\d))/gu, ",");
}

/** The noun's form for a count: "chat" for 1, "chats" otherwise; name `many` for an irregular plural ("person", "people"). */
export function plural(count: number, one: string, many = `${one}s`): string {
  return count === 1 ? one : many;
}

/**
 * A large count in few characters ("23", "12.5K", "5M"), cut down rather than rounded so it never claims more than it
 * is ("4,999,999" is "4.9M", not "5M"). Under ten thousand it is the grouped number.
 */
export function compactCount(count: number): string {
  if (count < 10_000) return grouped(count);
  const [unit, letter] = count < 1_000_000 ? [1_000, "K"] : [1_000_000, "M"];
  const tenths = Math.floor((count / unit) * 10) / 10;
  return `${String(tenths)}${letter}`;
}
