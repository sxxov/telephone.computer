import { STORE_PLAN_IDS, type StorePlanId } from "@common/contracts/plans";

/** Which way a Space's plan moves: to a bigger plan (at once, with a prorated charge) or a smaller one (at the renewal). */
export type PlanChangeDirection = "upgrade" | "downgrade";

/** The direction from the plan a Space has to the one picked, or null for the same plan. Plans are listed smallest first. */
export function changeDirection(
  from: StorePlanId,
  to: StorePlanId,
): PlanChangeDirection | null {
  const order = STORE_PLAN_IDS.indexOf(to) - STORE_PLAN_IDS.indexOf(from);
  if (order === 0) return null;
  return order > 0 ? "upgrade" : "downgrade";
}
