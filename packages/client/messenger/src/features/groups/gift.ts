import { IMPORT_GIFT_PER_SEAT } from "@common/contracts/limits";
import type { SpaceGift } from "../sync/usage-status";

// The import gift's words (C134): what a new Space is given, and the notice the first run shows with it.

const COUNT = new Intl.NumberFormat("en-US");

/** A credit count as the screens write it: "10,000". */
export function creditsText(credits: number): string {
  return COUNT.format(credits);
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

/** The heading under the picture. */
export const GIFT_HEADING = "Your Space comes with a gift";

/** What the count is the count of, under it. */
export const GIFT_CAPTION = "credits to memorise your history";

/** What a Space is given, said to someone who has already read the notice: the amount per seat, and what spends it. */
export function giftBody(): string {
  return `Every new Space starts with ${creditsText(IMPORT_GIFT_PER_SEAT)} credits for each seat. Each credit memorises one message, and your history spends them before this month's usage. Your messages are processed only to make memories, then discarded.`;
}

/**
 * The owner's first-run notice (C134), word for word, with the gift's count: the count follows the seats of the
 * plan, so a Team Space says 100,000.
 */
export function firstRunNotice(credits: number): string {
  return `Memorising your account counts against your monthly usage. As a welcome gift, here's ${creditsText(credits)} extra credits to get you up and going with all of your historical messages. Your messages are processed only to make memories, then discarded. Allowing telephone.computer to memorise your account lets it deliver you accurate answers from your friends or clients.`;
}

/** What a screen reader says of the gift: the whole count at once, never the numbers as they rise. */
export function giftLabel(credits: number): string {
  return `${creditsText(credits)} ${GIFT_CAPTION}`;
}

/**
 * Whether the page shows the first run's notice, and Got it marks it seen: the first Space of the first run, once
 * the gift's count is known (the notice names it). Without the count the page says only that the Space is ready,
 * and the notice is left for the next time.
 */
export function showsNotice(firstRun: boolean, gift: r<SpaceGift>): boolean {
  return firstRun && gift.kind === "gift";
}
