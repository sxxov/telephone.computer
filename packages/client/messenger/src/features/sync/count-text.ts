/** A count with thousands separators ("18,000"), the same on every device and locale. */
export function groupedCount(count: number): string {
  return String(count).replace(/\B(?=(\d{3})+(?!\d))/gu, ",");
}

/** A count with its noun: "1 chat", "120 chats". */
export function countWord(count: number, one: string, many: string): string {
  return `${groupedCount(count)} ${count === 1 ? one : many}`;
}
