// What the subscription step and All Plans show until billing is built. The
// owner sets prices and limits later (C129), so each shows as a bracketed
// placeholder, as the design does. The plan choice and the period have no
// effect yet: Subscribe runs the pilot-grant creation (P3-19 adds billing).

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
