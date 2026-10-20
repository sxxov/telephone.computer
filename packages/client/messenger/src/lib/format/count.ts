import { grouped, plural } from "./plural";

/** A count with its noun: "1 chat", "120 chats", "18,000 messages". */
export function countText(
  count: number,
  one: string,
  many = `${one}s`,
): string {
  return `${grouped(count)} ${plural(count, one, many)}`;
}
