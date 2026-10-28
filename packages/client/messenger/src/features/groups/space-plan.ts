import { STORE_PLANS, StorePlanId, type PlanId } from "@common/contracts/plans";
import { compactCount, countText, grouped } from "../../lib/format";
import type { SpaceSubscription } from "../billing/useSpaceSubscription";
import { planName, renewalDay } from "./plans";
import type { GroupItem } from "./requests";

// The plan row at the top of a Space (C137): the whole plan in a few lines, not a status word.

/** The glyph of each plan: one person, a team, a company (the plan page and the Space's plan row). */
export const PLAN_ICONS = {
  personal: "person",
  team: "people",
  company: "work",
} as const satisfies Record<StorePlanId, string>;

/**
 * A line the row holds until its figure is known: a no-break space, one line of the row's own text style, so the row has
 * its final height from the first frame and the figure takes its line without the page moving (C146, T13).
 */
const HELD_LINE = "\u00A0";

/** What the row is made from: the Space, its funding subscription, its members and its month's messages. */
export type SpacePlanFacts = {
  status: GroupItem["status"];
  /** The store subscription funding the Space; null for an operator's grant or while unknown. */
  subscription: r<SpaceSubscription> | null;
  /** The account's subscriptions are still being read, so whether a store funds the Space is not known yet. */
  reading: boolean;
  /** The plan of the Space's entitlement, from the server's list of Spaces; null when it does not say. */
  plan: PlanId | null;
  /** The members read so far (the first page holds any plan's seats); null while unread. */
  members: number | null;
  /** The month's messages used and the plan's quota; null while the usage is unread. */
  messages: { used: number; quota: number } | null;
};

export type SpacePlanRow = {
  title: string;
  /** The plan's figures, one fact a line. */
  subtitle: string;
  icon: (typeof PLAN_ICONS)[StorePlanId] | "space";
};

const STATUS_LINE: Partial<Record<GroupItem["status"], string>> = {
  provisioning: "Getting ready: AI is not available yet.",
  paused: "Paused: AI and sharing are off until the Space is paid again.",
  expired: "Expired.",
};

/** "Renews Nov 3", a downgrade waiting for it, a payment the store is retrying, or the day it ended. */
function renewalLine(
  subscription: r<SpaceSubscription>,
  timeZone?: string,
): string {
  const day = renewalDay(subscription.accessUntil, timeZone);
  switch (subscription.state) {
    case "active":
      return subscription.pendingPlan === null ||
        subscription.pendingPlan === subscription.plan
        ? `Renews ${day}`
        : `Changes to ${planName(subscription.pendingPlan)} on ${day}`;
    case "grace":
      return `Payment pending in the store · Access until ${day}`;
    case "lapsed":
    case "refunded":
    case "revoked":
      return `Ended ${day}`;
  }
}

/** What an enterprise plan is called; it has no store product, so it is not among the offers. */
const ENTERPRISE = "Enterprise";

/** The plan's name, an enterprise plan's included. */
function nameOf(plan: PlanId): string {
  return StorePlanId.allows(plan) ? planName(plan) : ENTERPRISE;
}

/**
 * The row's title: the store plan that funds the Space ("Team plan"), or else the plan of its entitlement. Once the
 * subscriptions are read and none funds it, the Space is on an operator's pilot grant (C134): the title stays
 * "Team plan" and the renewal's line says so (`renewalOf`); an enterprise plan is the operator's own ("Enterprise
 * plan"). "Plan" when nothing says.
 */
function titleOf(facts: r<SpacePlanFacts>): string {
  const store = facts.subscription?.plan ?? null;
  if (store !== null) return `${planName(store)} plan`;
  if (facts.plan === null) return "Plan";
  return `${nameOf(facts.plan)} plan`;
}

/** What the renewal's line says of a Space no store funds: an operator's pilot grant (C134) has no renewal. */
const PILOT_LINE = "Pilot access, no renewal";

/**
 * The line where the renewal goes, for a Space with a store plan's name and no subscription: held while the
 * subscriptions are read (a store may still fund it), the pilot's line once they are and none does. The title is
 * "Team plan" throughout, so nothing in the row is corrected when the reads end (C146, T13).
 */
function renewalOf(
  facts: r<SpacePlanFacts>,
  timeZone: string | undefined,
): string | undefined {
  if (facts.subscription !== null)
    return renewalLine(facts.subscription, timeZone);
  if (storePlanOf(facts) === null) return undefined;
  return facts.reading ? HELD_LINE : PILOT_LINE;
}

/** The store plan the row reads the seats and icon of, or null for an enterprise plan or none. */
function storePlanOf(facts: r<SpacePlanFacts>): StorePlanId | null {
  const plan = facts.subscription?.plan ?? facts.plan;
  return plan !== null && StorePlanId.allows(plan) ? plan : null;
}

/** "3 of 10 seats used", or the members alone when the plan's seats are not known here. */
function seatsLine(plan: StorePlanId | null, members: number): string {
  if (plan === null) return countText(members, "member");
  return `${String(members)} of ${grouped(STORE_PLANS[plan].seats)} seats used`;
}

/**
 * The Space's plan row (C137): its plan, then a line each for the seats used of the plan's, the month's messages
 * used of its quota, and when it renews or what changes then; a Space that is not active says so first. A Space an
 * operator funds has no store subscription, so its plan comes from its entitlement, named as a pilot (`titleOf`).
 */
export function spacePlanRow(
  facts: r<SpacePlanFacts>,
  timeZone?: string,
): SpacePlanRow {
  const plan = storePlanOf(facts);
  const lines = [
    STATUS_LINE[facts.status],
    facts.members === null ? HELD_LINE : seatsLine(plan, facts.members),
    facts.messages === null
      ? HELD_LINE
      : `${compactCount(facts.messages.used)} of ${compactCount(facts.messages.quota)} messages this month`,
    renewalOf(facts, timeZone),
  ].filter((line: string | undefined) => line !== undefined);
  return {
    title: titleOf(facts),
    subtitle: lines.join("\n"),
    icon: plan === null ? "space" : PLAN_ICONS[plan],
  };
}
