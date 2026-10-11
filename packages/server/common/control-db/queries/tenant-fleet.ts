import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { sql } from "kysely";
import type { ControlDb } from "../client";

type FleetState = {
  phase: "canary" | "remainder" | "complete";
  canaryCount: number;
  failedCount: number;
};

export function createTenantFleetQueries(
  control: ControlDb,
  clock: Clock,
  canaryPercent: number,
) {
  return {
    initialize: (targetVersion: number, signal: AbortSignal) =>
      initializeFleet(
        control,
        targetVersion,
        canaryPercent,
        clock.now(),
        signal,
      ),
    advance: (targetVersion: number, signal: AbortSignal) =>
      advanceFleet(control, targetVersion, clock.now(), signal),
    page: (targetVersion: number, limit: number) =>
      fleetPage(control, targetVersion, limit),
    recordVersion: (
      tenantId: string,
      actualVersion: number,
      signal: AbortSignal,
    ) => recordTenantVersion(control, tenantId, actualVersion, signal),
  };
}

async function initializeFleet(
  control: ControlDb,
  targetVersion: number,
  canaryPercent: number,
  now: number,
  signal: AbortSignal,
): Promise<void> {
  await control.withWriteRetry(
    () =>
      control.batch([
        sql`INSERT INTO tenant_fleet_rollouts (target_version, phase, created_at, updated_at)
      SELECT ${targetVersion}, 'canary', ${now}, ${now} WHERE EXISTS (
        SELECT 1 FROM tenants WHERE state = 'ready'
          AND (schema_version IS NULL OR schema_version < ${targetVersion})
      )
      ON CONFLICT (target_version) DO NOTHING`.compile(control.db),
        sql`INSERT INTO tenant_fleet_canaries (target_version, tenant_id)
      SELECT ${targetVersion}, user_id FROM tenants
      WHERE changes() = 1 AND state = 'ready'
        AND (schema_version IS NULL OR schema_version < ${targetVersion})
      ORDER BY user_id LIMIT max(1, (
        SELECT CAST((COUNT(*) * ${canaryPercent} + 99) / 100 AS INTEGER) FROM tenants
        WHERE state = 'ready' AND (schema_version IS NULL OR schema_version < ${targetVersion})
      ))`.compile(control.db),
      ]),
    signal,
  );
}

async function advanceFleet(
  control: ControlDb,
  targetVersion: number,
  now: number,
  signal: AbortSignal,
): Promise<FleetState | null> {
  await control.withWriteRetry(
    () =>
      control.batch([
        sql`UPDATE tenant_fleet_rollouts SET phase = 'remainder', updated_at = ${now}
      WHERE target_version = ${targetVersion} AND phase = 'canary' AND NOT EXISTS (
        SELECT 1 FROM tenant_fleet_canaries AS c JOIN tenants AS t ON t.user_id = c.tenant_id
        WHERE c.target_version = ${targetVersion} AND (
          t.schema_version IS NULL OR t.schema_version < ${targetVersion}
          OR NOT EXISTS (SELECT 1 FROM jobs WHERE state = 'succeeded'
            AND idempotency_key = 'migrate_tenant:' || c.tenant_id || ':' || ${String(targetVersion)})
        )
      )`.compile(control.db),
        sql`UPDATE tenant_fleet_rollouts SET phase = CASE WHEN EXISTS (
        SELECT 1 FROM tenants WHERE state = 'ready'
          AND (schema_version IS NULL OR schema_version < ${targetVersion})
      ) THEN 'remainder' ELSE 'complete' END, updated_at = ${now}
      WHERE target_version = ${targetVersion} AND phase <> 'canary'`.compile(
          control.db,
        ),
      ]),
    signal,
  );
  const result = await sql<FleetState>`SELECT phase,
    (SELECT COUNT(*) FROM tenant_fleet_canaries WHERE target_version = ${targetVersion}) AS canaryCount,
    (SELECT COUNT(*) FROM jobs AS failed WHERE failed.kind = 'migrate_tenant'
      AND failed.state IN ('failed_final', 'cancelled')
      AND json_extract(failed.payload, '$.targetVersion') = ${targetVersion}
      AND NOT EXISTS (SELECT 1 FROM jobs AS replacement
        WHERE replacement.idempotency_key = failed.idempotency_key
          AND replacement.state NOT IN ('failed_final', 'cancelled'))) AS failedCount
    FROM tenant_fleet_rollouts WHERE target_version = ${targetVersion}`.execute(
    control.db,
  );
  return result.rows[0] ?? null;
}

async function fleetPage(
  control: ControlDb,
  targetVersion: number,
  limit: number,
) {
  const result = await sql<{
    tenantId: string;
  }>`SELECT t.user_id AS tenantId FROM tenants AS t
    JOIN tenant_fleet_rollouts AS r ON r.target_version = ${targetVersion}
    WHERE t.state = 'ready' AND (
      (r.phase = 'canary' AND EXISTS (SELECT 1 FROM tenant_fleet_canaries AS c
        WHERE c.target_version = ${targetVersion} AND c.tenant_id = t.user_id))
      OR (r.phase = 'remainder' AND (t.schema_version IS NULL OR t.schema_version < ${targetVersion}))
    ) AND NOT EXISTS (SELECT 1 FROM jobs
      WHERE idempotency_key = 'migrate_tenant:' || t.user_id || ':' || ${String(targetVersion)})
    ORDER BY t.user_id LIMIT ${limit}`.execute(control.db);
  return result.rows;
}

async function recordTenantVersion(
  control: ControlDb,
  tenantId: string,
  actualVersion: number,
  signal: AbortSignal,
): Promise<void> {
  await control.withWriteRetry(async () => {
    const tenant = await control.db
      .selectFrom("tenants")
      .select("schema_version")
      .where("user_id", "=", tenantId)
      .executeTakeFirstOrThrow();
    if (
      tenant.schema_version !== null &&
      tenant.schema_version >= actualVersion
    )
      return;
    const result = await control.db
      .updateTable("tenants")
      .set({ schema_version: actualVersion })
      .where("user_id", "=", tenantId)
      .where("schema_version", "is", tenant.schema_version)
      .returning("user_id")
      .executeTakeFirst();
    if (result === undefined) throw new AppError("conflict", {});
  }, signal);
}
