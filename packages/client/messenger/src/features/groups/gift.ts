import { grouped } from "../../lib/format";
import type { SpaceGift } from "../sync/usage-status";

// The import gift's words (C134): what a new Space is given, in the owner's notice.

/** A credit count as the screens write it: "10,000". */
export function creditsText(credits: number): string {
  return grouped(credits);
}

/** How long the count takes to rise to the gift, in milliseconds: long enough to notice, short enough not to wait for. */
const COUNT_UP_MS = 1200;

/**
 * The count `elapsed` milliseconds into rising to `total`: it starts quickly and settles (ease-out), and is
 * whole credits throughout. At or past `COUNT_UP_MS` it is `total`.
 */
export function countAt(elapsed: number, total: number): number {
  if (elapsed <= 0) return 0;
  if (elapsed >= COUNT_UP_MS) return total;
  const left = 1 - elapsed / COUNT_UP_MS;
  return Math.floor(total * (1 - left * left * left));
}

/** What the count is the count of, under it (C137: the number over "credits"). */
export const GIFT_CAPTION = "credits";

/**
 * The owner's gift notice, word for word (R3-10), with the gift's count:
 * every new Space shows it (one page for every Space, C137), and the count
 * follows the seats of the plan, so a Team Space says 100,000.
 */
export function giftNotice(credits: number): readonly string[] {
  return [
    `As a welcome gift, we're providing you ${creditsText(credits)} extra credits to get you up & running with all of your historical messages, at no extra cost.`,
  ];
}

/** What a screen reader says of the gift: the whole count at once, never the numbers as they rise. */
export function giftLabel(credits: number): string {
  return `${creditsText(credits)} ${GIFT_CAPTION}`;
}

/**
 * Whether Got it marks the first run's notice seen: the first Space of the first run, once the gift's count is
 * known (the notice names it). Without the count the page says only that the Space is ready, and the notice is left
 * for the next time.
 */
export function showsNotice(firstRun: boolean, gift: r<SpaceGift>): boolean {
  return firstRun && gift.kind === "gift";
}
