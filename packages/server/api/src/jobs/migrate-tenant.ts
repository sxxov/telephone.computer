import type { createTenantFleetQueries } from "@server/common/control-db/queries/tenant-fleet";
import { MigrateTenantPayload } from "@server/common/jobs/kinds";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import type { createTenantPool } from "@server/common/tenant-db/pool";
import type { ControlHandler } from "../schedulers/control-jobs";

/**
 * The fleet migrator's job for one tenant. Its key names the tenant and the
 * target, so the fleet's sweep and a write waiting on the tenant share one job.
 */
export function tenantMigrationJob(tenantId: string, targetVersion: number) {
  return {
    kind: "migrate_tenant" as const,
    idempotencyKey: `migrate_tenant:${tenantId}:${targetVersion}`,
    priority: 0,
    payload: { tenantId, targetVersion },
  };
}

export function createMigrateTenantHandler(
  migrate: r<ReturnType<typeof createTenantPool>["migrate"]>,
  fleet: r<ReturnType<typeof createTenantFleetQueries>>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
): ControlHandler {
  return async (job, signal) => {
    const payload = MigrateTenantPayload.assert(JSON.parse(job.payload));
    const startedAt = clock.now();
    const receipt = await migrate(
      payload.tenantId,
      payload.targetVersion,
      signal,
    );
    // The tenant receipt survives a crash before this CAS or the fenced job completion.
    await fleet.recordVersion(payload.tenantId, receipt.schemaVersion, signal);
    logger.info("tenant.migrate", {
      tenantId: payload.tenantId,
      schemaVersion: receipt.schemaVersion,
      kind: receipt.kind,
      durationMs: clock.now() - startedAt,
    });
    return {
      kind: "complete",
      resultSummary: {
        tenantId: payload.tenantId,
        committedCount: receipt.kind === "migrated" ? 1 : 0,
      },
    };
  };
}
