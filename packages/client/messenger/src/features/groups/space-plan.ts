import { STORE_PLANS, type StorePlanId } from "@common/contracts/plans";
import type { SpaceSubscription } from "../billing/useSpaceSubscription";
import { planName, renewalDay } from "./plans";
import type { GroupItem } from "./requests";

// The plan row at the top of a Space (C137): the whole plan in a few lines, not a status word.

const COUNT = new Intl.NumberFormat("en-US");

/** The glyph of each plan: one person, a team, a company (the plan page and the Space's plan row). */
export const PLAN_ICONS = {
  personal: "person",
  team: "people",
  company: "work",
} as const satisfies Record<StorePlanId, string>;

/** What the row is made from: the Space, its funding subscription, its members and its month's messages. */
export type SpacePlanFacts = {
  status: GroupItem["status"];
  /** The store subscription funding the Space; null for an operator's grant or while unknown. */
  subscription: r<SpaceSubscription> | null;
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

/** "3 of 10 seats used", or the members alone when the plan's seats are not known here. */
function seatsLine(plan: StorePlanId | null, members: number): string {
  if (plan === null)
    return `${String(members)} ${members === 1 ? "member" : "members"}`;
  return `${String(members)} of ${COUNT.format(STORE_PLANS[plan].seats)} seats used`;
}

/**
 * The Space's plan row (C137): its plan, then a line each for the seats used of the plan's, the month's messages
 * used of its quota, and when it renews or what changes then; a Space that is not active says so first. A Space an
 * operator funds has no store plan here, so its row says "Plan" with the facts the app has.
 */
export function spacePlanRow(
  facts: r<SpacePlanFacts>,
  timeZone?: string,
): SpacePlanRow {
  const plan = facts.subscription?.plan ?? null;
  const lines = [
    STATUS_LINE[facts.status],
    facts.members === null ? undefined : seatsLine(plan, facts.members),
    facts.messages === null
      ? undefined
      : `${COUNT.format(facts.messages.used)} of ${COUNT.format(facts.messages.quota)} messages used this month`,
    facts.subscription === null
      ? undefined
      : renewalLine(facts.subscription, timeZone),
  ].filter((line: string | undefined) => line !== undefined);
  return {
    title: plan === null ? "Plan" : `${planName(plan)} plan`,
    subtitle: lines.join("\n"),
    icon: plan === null ? "space" : PLAN_ICONS[plan],
  };
}
