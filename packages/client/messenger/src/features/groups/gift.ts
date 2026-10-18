import type { SpaceGift } from "../sync/usage-status";

// The import gift's words (C134): what a new Space is given, in the owner's notice.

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

/** What the count is the count of, under it (C137: the number over "credits"). */
export const GIFT_CAPTION = "credits";

/**
 * The owner's gift notice (C134), word for word, with the gift's count, in the
 * paragraphs the owner marked (C137). Every new Space shows it (one page for
 * every Space, C137); the count follows the seats of the plan, so a Team Space
 * says 100,000.
 */
export function giftNotice(credits: number): readonly string[] {
  return [
    "Memorising your account counts against your monthly usage.",
    `As a welcome gift, here's ${creditsText(credits)} extra credits to get you up and going with all of your historical messages.`,
    "Your messages are processed only to make memories, then discarded. Allowing telephone.computer to memorise your account lets it deliver you accurate answers from your friends or clients.",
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
