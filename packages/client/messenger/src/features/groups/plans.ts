// What the subscription step and All Plans show, from the catalogue (C134): the plans' limits are the catalogue's,
// the prices are the stores' own, and the app decides neither. The plan chosen picks the store product Subscribe
// buys (features/billing).
import {
  STORE_PLAN_IDS,
  STORE_PLANS,
  type StorePlanId,
  type SupportLevel,
} from "@common/contracts/plans";
import type { FixedReason } from "../billing/change-state";
import type { PlanChangeDirection } from "../billing/direction";

/** The store billing is bought from, for the fine print and a restore. */
function storeName(platform: "ios" | "android"): string {
  return platform === "ios" ? "App Store" : "Google Play";
}

export function restoreText(platform: "ios" | "android"): string {
  return platform === "ios"
    ? "No earlier purchase found for this Apple Account."
    : "No earlier purchase found for this Google Account.";
}

/** What one plan shows (C134): the catalogue's copy and the store's price. */
export type PlanOffer = {
  id: StorePlanId;
  name: string;
  seats: number;
  monthlyMessages: number;
  support: SupportLevel;
  /**
   * What the plan includes, one fact a bullet: its seats (who they are for), its monthly messages, the new Space's
   * one-time import gift, and the support level when it is more than standard.
   */
  features: readonly string[];
  /** The store's localised price for a month, or null while the store has not given it. */
  price: string | null;
};

const OFFER_NAMES: Readonly<Record<StorePlanId, string>> = {
  personal: "Personal",
  team: "Team",
  company: "Company",
};

const SUPPORT_LINES: Readonly<Record<SupportLevel, string | null>> = {
  standard: null,
  priority: "Priority support",
  on_call: "On-call support",
};

const COUNT = new Intl.NumberFormat("en-US");

/** Who a plan's seats are for, the owner included (C134): "1 seat, just you", "10 seats: you and 9 others". */
function seatsFeature(seats: number): string {
  return seats === 1
    ? "1 seat, just you"
    : `${COUNT.format(seats)} seats: you and ${COUNT.format(seats - 1)} others`;
}

/**
 * The plans to show, smallest first, from the catalogue: the app shows these limits and never decides them. `prices`
 * holds the store's localised monthly price of each plan it has given one for.
 */
export function planOffers(
  prices: r<Partial<Record<StorePlanId, string>>>,
): readonly PlanOffer[] {
  return STORE_PLAN_IDS.map((id) => {
    const spec = STORE_PLANS[id];
    const support = SUPPORT_LINES[spec.support];
    return {
      id,
      name: OFFER_NAMES[id],
      seats: spec.seats,
      monthlyMessages: spec.monthlyMessages,
      support: spec.support,
      features: [
        seatsFeature(spec.seats),
        `${COUNT.format(spec.monthlyMessages)} AI-memorised messages a month`,
        `A one-time gift of ${COUNT.format(spec.seats * spec.giftPerSeat)} messages for your chat history`,
        ...(support === null ? [] : [support]),
      ],
      price: prices[id] ?? null,
    };
  });
}

/** The plan `id` of the offers; every store plan is always among them. */
export function offerFor(
  offers: readonly r<PlanOffer>[],
  id: StorePlanId,
): r<PlanOffer> {
  const found = offers.find((one) => one.id === id);
  if (found === undefined) throw new Error(`No plan ${id} in the catalogue`);
  return found;
}

/** The store's price for a month, as the plan's row says it, or what to say while the store has not given one. */
export function priceLine(offer: r<Pick<PlanOffer, "price">>): string {
  return offer.price === null
    ? "Price shown by the store"
    : `${offer.price} / month`;
}

/** The plan page's button: the price on it, so the tap that buys says what it costs (C134 store prices). */
export function subscribeLabel(offer: r<Pick<PlanOffer, "price">>): string {
  return offer.price === null
    ? "Subscribe"
    : `Subscribe for ${offer.price}/month`;
}

/**
 * The fine print under the plan (store guidelines for auto-renewing subscriptions): the price and its period, who
 * pays and through which store, that it renews until cancelled, and where to cancel.
 */
export function renewalNote(
  offer: r<Pick<PlanOffer, "price">>,
  platform: "ios" | "android",
): string {
  const price = offer.price === null ? "The store's price" : offer.price;
  return `${price} a month, billed to you as the Space owner through ${storeName(platform)}. It renews every month until you cancel; cancel anytime ${inStore(platform)}.`;
}

/**
 * When the chosen plan has no seat for everyone invited: what the plan page says, and the plan that fits.
 * Null when it fits.
 */
export function seatsNote(
  offer: r<Pick<PlanOffer, "name" | "seats">>,
  wanted: number,
  fits: r<Pick<PlanOffer, "name">>,
): string | null {
  if (offer.seats >= wanted) return null;
  const others = wanted - 1;
  const people = `${String(others)} ${others === 1 ? "person" : "people"} you invited`;
  return offer.seats === 1
    ? `${offer.name} is just for you, so the ${people} can't join. ${fits.name} has room for them.`
    : `${offer.name} has ${String(offer.seats)} seats, so not all of the ${people} can join. ${fits.name} has room for them.`;
}

/** What a plan includes, a bullet a line (C137: "multiline in point form"). */
export function planBullets(offer: r<Pick<PlanOffer, "features">>): string {
  return offer.features.map((feature: string) => `• ${feature}`).join("\n");
}

/** What a plan includes, on one line: its seats, its monthly messages and its support. */
export function planDetails(offer: r<Pick<PlanOffer, "features">>): string {
  return offer.features.join(" · ");
}

/** "in the App Store", "in Google Play". */
function inStore(platform: "ios" | "android"): string {
  return platform === "ios" ? "in the App Store" : "in Google Play";
}

/** The row that opens the store's own page for the subscription, where it is cancelled or its payment is updated. */
export function manageLabel(platform: "ios" | "android"): string {
  return `Manage ${inStore(platform)}`;
}

/** What the Plans screen of an existing Space says under its plans. */
export function changePlanNote(platform: "ios" | "android"): string {
  return `Your Space keeps its members and memories when its plan changes. The store charges for the change, and cancelling is ${inStore(platform)}.`;
}

/** The name of a store plan. */
export function planName(id: StorePlanId): string {
  return OFFER_NAMES[id];
}

/** The day a plan renews, in the phone's time zone unless one is given ("Nov 3"). */
export function renewalDay(at: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(new Date(at));
}

/** A plan's row to change to it: "Upgrade to Team", "Downgrade to Personal". */
export function changeActionLabel(
  direction: PlanChangeDirection,
  id: StorePlanId,
): string {
  return `${direction === "upgrade" ? "Upgrade" : "Downgrade"} to ${OFFER_NAMES[id]}`;
}

/** Under that row: an upgrade starts now, a downgrade when the plan renews (`renews` is that day). */
export function changeActionDetail(
  direction: PlanChangeDirection,
  renews: string,
): string {
  return direction === "upgrade" ? "Starts now" : `Starts ${renews}`;
}

/** The title of the plan that takes over at the renewal: "Personal · Starts Nov 3". */
export function pendingTitle(id: StorePlanId, renews: string): string {
  return `${OFFER_NAMES[id]} · Starts ${renews}`;
}

/** Under the plan the Space has while a downgrade waits: what it changes to and when. */
export function pendingNote(id: StorePlanId, renews: string): string {
  return `Changes to ${OFFER_NAMES[id]} on ${renews}.`;
}

/** Why a Space's plan cannot be changed in the app, in one line. */
export function fixedPlanNote(
  reason: FixedReason,
  platform: "ios" | "android",
): string {
  switch (reason) {
    case "granted":
      return "This plan was set up for you, so it can't be changed in the app.";
    case "other_store":
      return `This plan is billed through ${platform === "ios" ? "Google Play" : "the App Store"}, so it can only be changed there.`;
    case "inactive":
      return "This Space's subscription has ended, so its plan can't be changed.";
  }
}
