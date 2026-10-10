import { sql, type Kysely } from "kysely";

import type { ControlSchema } from "../../storage/src/control.js";
import {
  claimTenantIdentity,
  type TenantSchema,
} from "../../storage/src/tenant.js";
import { migrateTenant } from "../../storage/src/migrate.js";
import {
  claimTenantProvisioning,
  confirmTenantReady,
  readTenantOperation,
  recordTenantProvisioningCreateDispatched,
  recordTenantProvisioningFailure,
  recordTenantProvisioningReceipt,
  releaseTenantProvisioningClaim,
  renewTenantProvisioningClaim,
  type TenantProvisioningClaim,
} from "./tenants.js";
import type { TursoDatabase, TursoProvider } from "./turso.js";

export type ProvisionTenantResult =
  | { kind: "activated"; groupCount: number }
  | {
      kind:
        | "already_ready"
        | "not_found"
        | "stale_operation"
        | "ineligible"
        | "claim_held"
        | "claim_lost"
        | "configuration_collision"
        | "ambiguous_create"
        | "resource_collision"
        | "resource_missing"
        | "provider_unavailable"
        | "database_unavailable"
        | "identity_mismatch"
        | "migration_failed"
        | "schema_not_ready";
    };

export type OpenProvisionedTenant = (
  database: r<TursoDatabase>,
  sqlToken: string,
) => Promise<Kysely<TenantSchema>>;

export async function provisionTenant(
  controlDb: wr<Kysely<ControlSchema>>,
  tenantId: string,
  operationId: string,
  organization: string,
  group: string,
  provider: r<TursoProvider>,
  openDatabase: r<OpenProvisionedTenant>,
): Promise<ProvisionTenantResult> {
  const operation = await readTenantOperation(controlDb, tenantId);
  if (operation.kind === "not_found") return { kind: "not_found" };
  if (operation.operationId !== operationId || operation.kind === "failed") {
    return { kind: "stale_operation" };
  }
  if (operation.kind === "ready") return { kind: "already_ready" };

  const acquired = await claimTenantProvisioning(
    controlDb,
    tenantId,
    operationId,
    operation.generation,
    organization,
    group,
    crypto.randomUUID(),
    new Date().toISOString(),
  );
  if (acquired.kind !== "claimed") return { kind: acquired.kind };
  let claim: TenantProvisioningClaim = acquired.claim;
  let tenantDb: Kysely<TenantSchema> | undefined;

  const renew = async (): Promise<boolean> => {
    const result = await renewTenantProvisioningClaim(
      controlDb,
      claim.tenantId,
      claim.operationId,
      claim.generation,
      claim.claimId,
      claim.claimFence,
      new Date().toISOString(),
    );
    if (result.kind !== "updated") return false;
    claim = result.claim;
    return true;
  };
  const markFatal = async (
    code: "identity_mismatch" | "migration_failed",
  ): Promise<ProvisionTenantResult> => {
    const recorded = await recordTenantProvisioningFailure(
      controlDb,
      claim,
      code,
      new Date().toISOString(),
    );
    return { kind: recorded === "recorded" ? code : "claim_lost" };
  };

  try {
    if (!(await renew())) return { kind: "claim_lost" };

    let database: TursoDatabase | null;
    try {
      database = await provider.inspect(claim.databaseName);
    } catch {
      return { kind: "provider_unavailable" };
    }
    if (!(await renew())) return { kind: "claim_lost" };

    if (database === null) {
      if (claim.providerDatabaseId !== null) {
        return { kind: "resource_missing" };
      }
      const dispatch = await recordTenantProvisioningCreateDispatched(
        controlDb,
        claim,
        new Date().toISOString(),
      );
      if (dispatch.kind === "stale_claim") return { kind: "claim_lost" };
      if (dispatch.kind === "updated") claim = dispatch.claim;
      let created;
      try {
        created = await provider.create(claim.databaseName);
      } catch {
        return { kind: "provider_unavailable" };
      }
      if (!(await renew())) return { kind: "claim_lost" };
      if (created !== "already_exists") {
        if (created.name !== claim.databaseName) {
          return { kind: "resource_collision" };
        }
        const recorded = await recordTenantProvisioningReceipt(
          controlDb,
          claim,
          {
            databaseId: created.id,
            databaseName: created.name,
            hostname: created.hostname,
            organizationId: organization,
            groupName: group,
          },
          new Date().toISOString(),
        );
        if (recorded.kind === "stale_claim") return { kind: "claim_lost" };
        if (recorded.kind === "receipt_collision") {
          return { kind: "resource_collision" };
        }
        if (recorded.kind === "updated") claim = recorded.claim;
      }
      try {
        database = await provider.inspect(claim.databaseName);
      } catch {
        return { kind: "provider_unavailable" };
      }
      if (database === null) return { kind: "ambiguous_create" };
      if (!(await renew())) return { kind: "claim_lost" };
    }

    if (
      database.name !== claim.databaseName ||
      database.group !== group ||
      (claim.providerDatabaseId !== null &&
        (claim.providerDatabaseId !== database.id ||
          claim.providerDatabaseName !== database.name ||
          claim.providerHostname !== database.hostname ||
          claim.providerOrganizationId !== organization ||
          claim.providerReceiptGroupName !== group))
    ) {
      return { kind: "resource_collision" };
    }

    let sqlToken: string;
    try {
      sqlToken = await provider.mint(claim.databaseName);
      tenantDb = await openDatabase(database, sqlToken);
    } catch {
      return { kind: "database_unavailable" };
    }
    if (!(await renew())) return { kind: "claim_lost" };

    let identity: { tenant_id: string; database_name: string } | undefined;
    try {
      const existing = await sql<{
        name: string;
      }>`SELECT name FROM sqlite_master
        WHERE type = 'table' AND name = 'tenant_identity'`.execute(tenantDb);
      if (existing.rows.length !== 0) {
        identity = await tenantDb
          .selectFrom("tenant_identity")
          .select(["tenant_id", "database_name"])
          .where("id", "=", 1)
          .executeTakeFirst();
      }
    } catch {
      return { kind: "database_unavailable" };
    }
    if (
      identity !== undefined &&
      (identity.tenant_id !== tenantId ||
        identity.database_name !== claim.databaseName)
    ) {
      return markFatal("identity_mismatch");
    }
    if (claim.providerDatabaseId === null) {
      if (claim.createDispatchedAt === null || identity === undefined) {
        return { kind: "ambiguous_create" };
      }
      const recorded = await recordTenantProvisioningReceipt(
        controlDb,
        claim,
        {
          databaseId: database.id,
          databaseName: database.name,
          hostname: database.hostname,
          organizationId: organization,
          groupName: group,
        },
        new Date().toISOString(),
      );
      if (recorded.kind !== "updated") {
        return {
          kind:
            recorded.kind === "receipt_collision"
              ? "resource_collision"
              : "claim_lost",
        };
      }
      claim = recorded.claim;
    }
    if (!(await renew())) return { kind: "claim_lost" };

    try {
      await migrateTenant(tenantDb);
      await claimTenantIdentity(tenantDb, tenantId, claim.databaseName);
    } catch {
      return markFatal("migration_failed");
    }
    if (!(await renew())) return { kind: "claim_lost" };
    const activation = await confirmTenantReady(
      controlDb,
      tenantDb,
      claim,
      new Date().toISOString(),
    );
    if (activation.kind === "identity_mismatch") {
      return markFatal("identity_mismatch");
    }
    if (activation.kind === "schema_not_ready") {
      return markFatal("migration_failed");
    }
    return activation;
  } finally {
    if (tenantDb !== undefined) await tenantDb.destroy();
    await releaseTenantProvisioningClaim(
      controlDb,
      claim.tenantId,
      claim.operationId,
      claim.generation,
      claim.claimId,
      claim.claimFence,
      new Date().toISOString(),
    );
  }
}
