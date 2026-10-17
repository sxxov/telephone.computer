// What the subscription step and All Plans show. The cards below still show
// placeholders; `planOffers` is the real plan copy from the catalogue (C134),
// with the store's own prices, which the Plans screen is rebuilt on (BP-05).
// The plan chooses the store product Subscribe buys (features/billing).
import {
  STORE_PLAN_IDS,
  STORE_PLANS,
  type StorePlanId,
  type SupportLevel,
} from "@common/contracts/plans";

export type PlanKey = "space" | "plus";
export type Period = "monthly" | "yearly";

export const PRICE = "[PRICE]";
const MEMBERS = "Up to [N] members";

/** What the card on the subscription step lists. */
export const SPACE_PLAN_FEATURES: readonly string[] = [
  "Shared memories across members",
  "Reply suggestions from shared memories",
  MEMBERS,
  "30-day recovery if you cancel",
];

const SHARED_FEATURES: readonly string[] = [
  MEMBERS,
  "Up to [N] memories",
  "Suggestions from shared memories",
];

export type Plan = {
  key: PlanKey;
  name: string;
  features: readonly string[];
};

/** The plans on All Plans; Space Plus adds refining a suggestion with a prompt. */
export const PLANS: readonly Plan[] = [
  { key: "space", name: "Space", features: SHARED_FEATURES },
  {
    key: "plus",
    name: "Space Plus",
    features: [...SHARED_FEATURES, "Refine any suggestion with a prompt"],
  },
];

/** The word after a price. */
export function periodText(period: Period): string {
  return period === "yearly" ? "/ year" : "/ month";
}

export function billingText(period: Period): string {
  return period === "yearly"
    ? "Billed once a year"
    : "Billed monthly, cancel anytime";
}

export const YEARLY_SAVING = "Save [X]%";

/** The segments of the period control. */
export const PERIODS: readonly { key: Period; label: string }[] = [
  { key: "monthly", label: "Monthly" },
  { key: "yearly", label: `Yearly · ${YEARLY_SAVING}` },
];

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

/** "Continue with Space Plus". */
export function continueLabel(plan: r<Plan>): string {
  return `Continue with ${plan.name}`;
}

/** What one plan card shows (C134): the catalogue's copy and the store's price. */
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
