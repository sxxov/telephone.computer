import { STORE_PLANS, type StorePlanId } from "@common/contracts/plans";
import type { Clock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import { sql } from "kysely";
import type { ControlDb } from "../client";

/**
 * The staging plan bypass's grants (C150). A person on the allowlist gets an operator grant of their plan, which
 * the Space creation consumes exactly like one from `scripts/grant-pilot.ts`, so nothing downstream knows a bypass
 * was used: the Space's entitlement, seats and monthly messages come from the grant.
 */
export function createStagingGrantQueries(control: ControlDb, clock: Clock) {
  return {
    /**
     * Makes sure `tenantId` has a grant no Space has used: adds one of `plan` only when it has none, in one
     * statement, so two replicas answering at once, or a request repeated after a timeout, leave one. Spaces the
     * person makes one after another each ask again. `minted` says whether this call added the grant.
     */
    async ensureUnused(
      tenantId: string,
      plan: StorePlanId,
      signal: AbortSignal,
    ): Promise<{ minted: boolean }> {
      const terms = STORE_PLANS[plan];
      const result = await control.withWriteRetry(
        () =>
          control.run(
            sql`INSERT INTO pilot_grants (id, tenant_id, issued_at, consumed_group_id, plan, seats, monthly_messages, source)
              SELECT ${`staging-grant-${uuidv7()}`}, ${tenantId}, ${clock.now()}, NULL, ${plan}, ${terms.seats},
                ${terms.monthlyMessages}, 'operator'
              WHERE NOT EXISTS (SELECT 1 FROM pilot_grants WHERE tenant_id = ${tenantId} AND consumed_group_id IS NULL)`,
          ),
        signal,
      );
      return { minted: result.rowsAffected > 0 };
    },
  };
}
