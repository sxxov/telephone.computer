import type {
  PlanBypass,
  PlanBypassResult,
} from "@common/contracts/http/billing";
import type { createStagingGrantQueries } from "@server/common/control-db/queries/staging-grants";
import type { createLogger } from "@server/common/platform/logger";
import type { StagingBypass } from "./staging-bypass";

type Grants = Pick<
  ReturnType<typeof createStagingGrantQueries>,
  "ensureUnused"
>;

/**
 * The staging plan bypass (C150) as the billing route uses it. Without a bypass (every deployment but staging, or
 * staging without a list) every claim is `none` and nothing is read or written. With one, a listed number gets an
 * unused operator grant of its plan, so the Space creation that follows needs no store purchase. A number that is not
 * listed gets the same `none` as production, so the answer never says who is on the list. The number itself is never
 * logged or stored.
 */
export function createPlanBypass(
  bypass: StagingBypass | null,
  grants: r<Grants>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  return {
    async claim(
      actor: string,
      input: r<PlanBypass>,
      requestId: string,
      signal: AbortSignal,
    ): Promise<PlanBypassResult> {
      const plan = bypass?.planOf(input.phone) ?? null;
      if (plan === null) return { kind: "none" };
      const { minted } = await grants.ensureUnused(actor, plan, signal);
      // Only the outcome is logged: not the number, not who it belongs to.
      logger.info("billing.plan_bypass", {
        requestId,
        kind: "granted",
        state: minted ? "minted" : "present",
      });
      return { kind: "granted", plan };
    },
  };
}
export type PlanBypassService = ReturnType<typeof createPlanBypass>;
