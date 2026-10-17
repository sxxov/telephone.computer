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

/** The plan the subscription step offers first: Personal (C134). */
export const DEFAULT_PLAN: StorePlanId = "personal";

/** The store billing is bought from, for the fine print and a restore. */
function storeName(platform: "ios" | "android"): string {
  return platform === "ios" ? "App Store" : "Google Play";
}

export function restoreText(platform: "ios" | "android"): string {
  return platform === "ios"
    ? "No earlier purchase found for this Apple Account."
    : "No earlier purchase found for this Google Account.";
}

export function billingNote(platform: "ios" | "android"): string {
  return `Billed to you as the Space owner through the ${storeName(platform)}. Cancel anytime.`;
}

/** What one plan shows (C134): the catalogue's copy and the store's price. */
export type PlanOffer = {
  id: StorePlanId;
  name: string;
  seats: number;
  monthlyMessages: number;
  support: SupportLevel;
  /** The lines under the name: seats, monthly messages, and the support level when it is more than standard. */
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
        spec.seats === 1 ? "1 seat" : `${COUNT.format(spec.seats)} seats`,
        `${COUNT.format(spec.monthlyMessages)} AI-memorised messages a month`,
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

/** What a plan includes, on one line: its seats, its monthly messages and its support. */
export function planDetails(offer: r<Pick<PlanOffer, "features">>): string {
  return offer.features.join(" · ");
}

/** "Continue with Team". */
export function continueLabel(offer: r<Pick<PlanOffer, "name">>): string {
  return `Continue with ${offer.name}`;
}

/** Enterprise has no store product (C134): an operator provisions it, so its row is a way to ask. */
export const ENTERPRISE_OFFER = {
  name: "Enterprise",
  title: "Contact us",
  details: "More seats, custom limits and an invoice, set up for you.",
} as const;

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
