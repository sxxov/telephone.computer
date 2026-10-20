import { NATIVE_UNREAD_COUNT_MAX } from "@common/contracts/limits";

/** The native count stops at its cap, so a count at or past it reads "99+" rather than growing the badge. */
export function badgeCap(count: number): string {
  return count >= NATIVE_UNREAD_COUNT_MAX
    ? `${String(NATIVE_UNREAD_COUNT_MAX - 1)}+`
    : String(count);
}
