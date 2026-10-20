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
