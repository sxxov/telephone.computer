import { createHash } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";

import {
  advanceGroupAccess,
  type ControlSchema,
} from "../../storage/src/control.js";
import {
  establishIngestFence as establishTenantIngestFence,
  type IngestFenceInput,
  type TenantSchema,
} from "../../storage/src/tenant.js";
import {
  RECEIVED_BATCHES_SQL,
  RECEIVED_BATCH_MEMBERS_SQL,
  RECEIVED_STAGE_ATTEMPTS_SQL,
} from "../../storage/migrations/tenant/011-received-manifests.js";

import { SOURCE_ADMISSION_TABLES } from "../../storage/migrations/tenant/012-source-revision-claims.js";

import {
  OBSERVED_WORK_TABLES,
  OBSERVED_ATTEMPT_TRIGGERS,
} from "../../storage/migrations/tenant/013-observed-work-receipts.js";

import {
  OBSERVED_CONTEXT_PROOF_TABLES,
  OBSERVED_CONTEXT_PROOF_INDEXES,
} from "../../storage/migrations/tenant/014-observed-snapshot-context-proofs.js";

import {
  INGEST_FENCE_TERMINALS_SQL,
  INGEST_FENCE_TERMINALS_IMMUTABLE_SQL,
  INGEST_FENCE_TERMINALS_DELETE_SQL,
} from "../../storage/migrations/tenant/015-ingest-fence-terminals.js";

import { RECEIVED_CONTINUATION_TABLES } from "../../storage/migrations/tenant/016-admitted-upload-continuations.js";

export const TENANT_SCHEMA_VERSION = 16;
export const TENANT_PROVISIONING_CLAIM_LEASE_MS = 120_000;

export type { IngestFenceInput } from "../../storage/src/tenant.js";

export function establishIngestFence(
  db: wr<Kysely<TenantSchema>>,
  proposed: r<IngestFenceInput>,
): ReturnType<typeof establishTenantIngestFence> {
  return establishTenantIngestFence(db, proposed);
}

export interface TenantProvisioningClaim {
  tenantId: string;
  operationId: string;
  generation: number;
  databaseName: string;
  claimId: string;
  claimFence: number;
  expiresAt: string;
  organizationId: string;
  providerGroupName: string;
  fundingPaidGroupId: string;
  createDispatchedAt: string | null;
  providerDatabaseId: string | null;
  providerDatabaseName: string | null;
  providerHostname: string | null;
  providerOrganizationId: string | null;
  providerReceiptGroupName: string | null;
}

export type TenantProvisioningClaimResult =
  | { kind: "claimed"; claim: TenantProvisioningClaim }
  | { kind: "claim_held" }
  | { kind: "configuration_collision" }
  | { kind: "ineligible" }
  | { kind: "stale_operation" }
  | { kind: "not_found" };

export type TenantProvisioningClaimUpdate =
  | { kind: "updated"; claim: TenantProvisioningClaim }
  | { kind: "already_recorded" }
  | { kind: "receipt_collision" }
  | { kind: "stale_claim" };

export interface TenantProviderReceipt {
  databaseId: string;
  databaseName: string;
  hostname: string;
  organizationId: string;
  groupName: string;
}

function claimTimes(now: string): { now: string; expiresAt: string } {
  const timestamp = Date.parse(now);
  if (
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString() !== now
  ) {
    throw new Error("Provisioning claim time must be canonical ISO UTC");
  }
  return {
    now,
    expiresAt: new Date(
      timestamp + TENANT_PROVISIONING_CLAIM_LEASE_MS,
    ).toISOString(),
  };
}

async function readProvisioningClaim(
  db: r<Kysely<ControlSchema>>,
  tenantId: string,
): Promise<TenantProvisioningClaim | null> {
  const row = await db
    .selectFrom("tenant_operations")
    .innerJoin("tenants", "tenants.tenant_id", "tenant_operations.tenant_id")
    .select([
      "tenant_operations.tenant_id",
      "tenant_operations.operation_id",
      "tenant_operations.generation",
      "tenant_operations.state",
      "tenants.database_name",
      "tenant_operations.provision_claim_id",
      "tenant_operations.provision_claim_fence",
      "tenant_operations.provision_claim_expires_at",
      "tenant_operations.provision_expected_organization_id",
      "tenant_operations.provision_expected_group_name",
      "tenant_operations.provision_funding_paid_group_id",
      "tenant_operations.provision_create_dispatched_at",
      "tenant_operations.provision_provider_database_id",
      "tenant_operations.provision_provider_database_name",
      "tenant_operations.provision_provider_hostname",
      "tenant_operations.provision_provider_organization_id",
      "tenant_operations.provision_provider_group_name",
    ])
    .where("tenant_operations.tenant_id", "=", tenantId)
    .executeTakeFirst();
  if (
    row === undefined ||
    row.state !== "pending" ||
    row.provision_claim_id === null ||
    row.provision_claim_expires_at === null ||
    row.provision_expected_organization_id === null ||
    row.provision_expected_group_name === null ||
    row.provision_funding_paid_group_id === null
  ) {
    return null;
  }
  return {
    tenantId: row.tenant_id,
    operationId: row.operation_id,
    generation: row.generation,
    databaseName: row.database_name,
    claimId: row.provision_claim_id,
    claimFence: row.provision_claim_fence,
    expiresAt: row.provision_claim_expires_at,
    organizationId: row.provision_expected_organization_id,
    providerGroupName: row.provision_expected_group_name,
    fundingPaidGroupId: row.provision_funding_paid_group_id,
    createDispatchedAt: row.provision_create_dispatched_at,
    providerDatabaseId: row.provision_provider_database_id,
    providerDatabaseName: row.provision_provider_database_name,
    providerHostname: row.provision_provider_hostname,
    providerOrganizationId: row.provision_provider_organization_id,
    providerReceiptGroupName: row.provision_provider_group_name,
  };
}

export async function claimTenantProvisioning(
  db: wr<Kysely<ControlSchema>>,
  tenantId: string,
  operationId: string,
  generation: number,
  organizationId: string,
  providerGroupName: string,
  claimId: string,
  now: string,
): Promise<TenantProvisioningClaimResult> {
  const times = claimTimes(now);
  if (
    tenantId === "" ||
    operationId === "" ||
    organizationId === "" ||
    providerGroupName === "" ||
    claimId === ""
  ) {
    throw new Error("Provisioning claim identifiers must not be empty");
  }
  const updated = await db
    .updateTable("tenant_operations")
    .set({
      provision_claim_id: claimId,
      provision_claim_expires_at: times.expiresAt,
      provision_claim_fence: sql<number>`provision_claim_fence + 1`,
      provision_expected_organization_id: sql<string>`COALESCE(provision_expected_organization_id, ${organizationId})`,
      provision_expected_group_name: sql<string>`COALESCE(provision_expected_group_name, ${providerGroupName})`,
      provision_funding_paid_group_id: sql<string>`(SELECT paid_group.id
        FROM paid_groups AS paid_group
        JOIN group_entitlements AS entitlement ON entitlement.group_id = paid_group.id
        JOIN memberships AS owner ON owner.group_id = paid_group.id
        WHERE paid_group.owner_tenant_id = tenant_operations.tenant_id
          AND paid_group.status = 'provisioning'
          AND entitlement.active = 1
          AND owner.tenant_id = tenant_operations.tenant_id
          AND owner.active = 1
          AND owner.role = 'owner'
        ORDER BY paid_group.id
        LIMIT 1)`,
    })
    .where("tenant_id", "=", tenantId)
    .where("operation_id", "=", operationId)
    .where("generation", "=", generation)
    .where("state", "=", "pending")
    .where(
      sql<boolean>`(provision_claim_id IS NULL OR provision_claim_expires_at <= ${times.now})`,
    )
    .where(
      sql<boolean>`(provision_expected_organization_id IS NULL OR provision_expected_organization_id = ${organizationId})`,
    )
    .where(
      sql<boolean>`(provision_expected_group_name IS NULL OR provision_expected_group_name = ${providerGroupName})`,
    )
    .where(
      sql<boolean>`EXISTS (
      SELECT 1 FROM paid_groups AS paid_group
      JOIN group_entitlements AS entitlement ON entitlement.group_id = paid_group.id
      JOIN memberships AS owner ON owner.group_id = paid_group.id
      WHERE paid_group.owner_tenant_id = tenant_operations.tenant_id
        AND paid_group.status = 'provisioning'
        AND entitlement.active = 1
        AND owner.tenant_id = tenant_operations.tenant_id
        AND owner.active = 1
        AND owner.role = 'owner'
    )`,
    )
    .executeTakeFirst();
  if (updated.numUpdatedRows === 1n) {
    const claim = await readProvisioningClaim(db, tenantId);
    if (claim === null) throw new Error("Provisioning claim row disappeared");
    return { kind: "claimed", claim };
  }

  const operation = await db
    .selectFrom("tenant_operations")
    .select([
      "operation_id",
      "generation",
      "state",
      "provision_claim_expires_at",
      "provision_expected_organization_id",
      "provision_expected_group_name",
    ])
    .where("tenant_id", "=", tenantId)
    .executeTakeFirst();
  if (operation === undefined) return { kind: "not_found" };
  if (
    operation.operation_id !== operationId ||
    operation.generation !== generation ||
    operation.state !== "pending"
  ) {
    return { kind: "stale_operation" };
  }
  if (
    (operation.provision_expected_organization_id !== null &&
      operation.provision_expected_organization_id !== organizationId) ||
    (operation.provision_expected_group_name !== null &&
      operation.provision_expected_group_name !== providerGroupName)
  ) {
    return { kind: "configuration_collision" };
  }
  if (
    operation.provision_claim_expires_at !== null &&
    operation.provision_claim_expires_at > times.now
  ) {
    return { kind: "claim_held" };
  }
  return { kind: "ineligible" };
}

export async function renewTenantProvisioningClaim(
  db: wr<Kysely<ControlSchema>>,
  tenantId: string,
  operationId: string,
  generation: number,
  claimId: string,
  claimFence: number,
  now: string,
): Promise<TenantProvisioningClaimUpdate> {
  const times = claimTimes(now);
  const updated = await db
    .updateTable("tenant_operations")
    .set({
      provision_claim_expires_at: sql<string>`CASE
        WHEN provision_claim_expires_at < ${times.expiresAt} THEN ${times.expiresAt}
        ELSE provision_claim_expires_at
      END`,
    })
    .where("tenant_id", "=", tenantId)
    .where("operation_id", "=", operationId)
    .where("generation", "=", generation)
    .where("state", "=", "pending")
    .where("provision_claim_id", "=", claimId)
    .where("provision_claim_fence", "=", claimFence)
    .where("provision_claim_expires_at", ">", times.now)
    .where(
      sql<boolean>`EXISTS (
      SELECT 1 FROM paid_groups AS paid_group
      JOIN group_entitlements AS entitlement ON entitlement.group_id = paid_group.id
      JOIN memberships AS owner ON owner.group_id = paid_group.id
      WHERE paid_group.id = tenant_operations.provision_funding_paid_group_id
        AND paid_group.owner_tenant_id = tenant_operations.tenant_id
        AND paid_group.status = 'provisioning'
        AND entitlement.active = 1
        AND owner.tenant_id = tenant_operations.tenant_id
        AND owner.active = 1
        AND owner.role = 'owner'
    )`,
    )
    .executeTakeFirst();
  if (updated.numUpdatedRows !== 1n) return { kind: "stale_claim" };
  const claim = await readProvisioningClaim(db, tenantId);
  if (claim === null) throw new Error("Renewed provisioning claim disappeared");
  return { kind: "updated", claim };
}

export async function releaseTenantProvisioningClaim(
  db: wr<Kysely<ControlSchema>>,
  tenantId: string,
  operationId: string,
  generation: number,
  claimId: string,
  claimFence: number,
  now: string,
): Promise<"released" | "stale_claim"> {
  const times = claimTimes(now);
  const updated = await db
    .updateTable("tenant_operations")
    .set({ provision_claim_id: null, provision_claim_expires_at: null })
    .where("tenant_id", "=", tenantId)
    .where("operation_id", "=", operationId)
    .where("generation", "=", generation)
    .where("state", "=", "pending")
    .where("provision_claim_id", "=", claimId)
    .where("provision_claim_fence", "=", claimFence)
    .where("provision_claim_expires_at", ">", times.now)
    .executeTakeFirst();
  return updated.numUpdatedRows === 1n ? "released" : "stale_claim";
}

export async function readCurrentTenantProvisioningClaim(
  db: r<Kysely<ControlSchema>>,
  tenantId: string,
  operationId: string,
  now: string,
): Promise<TenantProvisioningClaim | null> {
  const times = claimTimes(now);
  const claim = await readProvisioningClaim(db, tenantId);
  if (
    claim === null ||
    claim.operationId !== operationId ||
    claim.expiresAt <= times.now
  ) {
    return null;
  }
  const eligible = await db
    .selectFrom("paid_groups")
    .innerJoin(
      "group_entitlements",
      "group_entitlements.group_id",
      "paid_groups.id",
    )
    .innerJoin("memberships", "memberships.group_id", "paid_groups.id")
    .select("paid_groups.id")
    .where("paid_groups.id", "=", claim.fundingPaidGroupId)
    .where("paid_groups.owner_tenant_id", "=", tenantId)
    .where("paid_groups.status", "=", "provisioning")
    .where("group_entitlements.active", "=", 1)
    .where("memberships.tenant_id", "=", tenantId)
    .where("memberships.active", "=", 1)
    .where("memberships.role", "=", "owner")
    .executeTakeFirst();
  return eligible === undefined ? null : claim;
}

export async function recordTenantProvisioningCreateDispatched(
  db: wr<Kysely<ControlSchema>>,
  claim: r<TenantProvisioningClaim>,
  now: string,
): Promise<TenantProvisioningClaimUpdate> {
  const times = claimTimes(now);
  const updated = await db
    .updateTable("tenant_operations")
    .set({ provision_create_dispatched_at: times.now })
    .where("tenant_id", "=", claim.tenantId)
    .where("operation_id", "=", claim.operationId)
    .where("generation", "=", claim.generation)
    .where("state", "=", "pending")
    .where("provision_claim_id", "=", claim.claimId)
    .where("provision_claim_fence", "=", claim.claimFence)
    .where("provision_claim_expires_at", ">", times.now)
    .where("provision_expected_organization_id", "=", claim.organizationId)
    .where("provision_expected_group_name", "=", claim.providerGroupName)
    .where("provision_create_dispatched_at", "is", null)
    .where(
      sql<boolean>`EXISTS (
      SELECT 1 FROM paid_groups AS paid_group
      JOIN group_entitlements AS entitlement ON entitlement.group_id = paid_group.id
      JOIN memberships AS owner ON owner.group_id = paid_group.id
      WHERE paid_group.id = tenant_operations.provision_funding_paid_group_id
        AND paid_group.owner_tenant_id = tenant_operations.tenant_id
        AND paid_group.status = 'provisioning'
        AND entitlement.active = 1
        AND owner.tenant_id = tenant_operations.tenant_id
        AND owner.active = 1
        AND owner.role = 'owner'
    )`,
    )
    .executeTakeFirst();
  if (updated.numUpdatedRows === 1n) {
    const current = await readProvisioningClaim(db, claim.tenantId);
    if (current === null) throw new Error("Provisioning claim disappeared");
    return { kind: "updated", claim: current };
  }
  const current = await readProvisioningClaim(db, claim.tenantId);
  if (
    current === null ||
    current.operationId !== claim.operationId ||
    current.generation !== claim.generation ||
    current.claimId !== claim.claimId ||
    current.claimFence !== claim.claimFence ||
    current.expiresAt <= times.now
  ) {
    return { kind: "stale_claim" };
  }
  return current.createDispatchedAt === null
    ? { kind: "stale_claim" }
    : { kind: "already_recorded" };
}

export async function recordTenantProvisioningReceipt(
  db: wr<Kysely<ControlSchema>>,
  claim: r<TenantProvisioningClaim>,
  receipt: r<TenantProviderReceipt>,
  now: string,
): Promise<TenantProvisioningClaimUpdate> {
  const times = claimTimes(now);
  if (
    receipt.databaseId === "" ||
    receipt.databaseName === "" ||
    receipt.hostname === "" ||
    receipt.organizationId === "" ||
    receipt.groupName === ""
  ) {
    throw new Error("Provider receipt fields must not be empty");
  }
  if (
    receipt.databaseName !== claim.databaseName ||
    receipt.organizationId !== claim.organizationId ||
    receipt.groupName !== claim.providerGroupName
  ) {
    return { kind: "receipt_collision" };
  }
  const updated = await db
    .updateTable("tenant_operations")
    .set({
      provision_provider_database_id: receipt.databaseId,
      provision_provider_database_name: receipt.databaseName,
      provision_provider_hostname: receipt.hostname,
      provision_provider_organization_id: receipt.organizationId,
      provision_provider_group_name: receipt.groupName,
    })
    .where("tenant_id", "=", claim.tenantId)
    .where("operation_id", "=", claim.operationId)
    .where("generation", "=", claim.generation)
    .where("state", "=", "pending")
    .where("provision_claim_id", "=", claim.claimId)
    .where("provision_claim_fence", "=", claim.claimFence)
    .where("provision_claim_expires_at", ">", times.now)
    .where("provision_expected_organization_id", "=", claim.organizationId)
    .where("provision_expected_group_name", "=", claim.providerGroupName)
    .where("provision_create_dispatched_at", "is not", null)
    .where(
      sql<boolean>`(
      provision_provider_database_id IS NULL OR provision_provider_database_id = ${receipt.databaseId}
    )`,
    )
    .where(
      sql<boolean>`(
      provision_provider_database_name IS NULL OR provision_provider_database_name = ${receipt.databaseName}
    )`,
    )
    .where(
      sql<boolean>`(
      provision_provider_hostname IS NULL OR provision_provider_hostname = ${receipt.hostname}
    )`,
    )
    .where(
      sql<boolean>`(
      provision_provider_organization_id IS NULL OR provision_provider_organization_id = ${receipt.organizationId}
    )`,
    )
    .where(
      sql<boolean>`(
      provision_provider_group_name IS NULL OR provision_provider_group_name = ${receipt.groupName}
    )`,
    )
    .where(
      sql<boolean>`(
      provision_provider_database_id IS NULL OR
      provision_provider_database_name IS NULL OR
      provision_provider_hostname IS NULL OR
      provision_provider_organization_id IS NULL OR
      provision_provider_group_name IS NULL
    )`,
    )
    .executeTakeFirst();
  if (updated.numUpdatedRows === 1n) {
    const current = await readProvisioningClaim(db, claim.tenantId);
    if (current === null) throw new Error("Provisioning claim disappeared");
    return { kind: "updated", claim: current };
  }
  const current = await readProvisioningClaim(db, claim.tenantId);
  if (
    current === null ||
    current.operationId !== claim.operationId ||
    current.generation !== claim.generation ||
    current.claimId !== claim.claimId ||
    current.claimFence !== claim.claimFence ||
    current.expiresAt <= times.now
  ) {
    return { kind: "stale_claim" };
  }
  if (
    current.providerDatabaseId !== null &&
    (current.providerDatabaseId !== receipt.databaseId ||
      current.providerDatabaseName !== receipt.databaseName ||
      current.providerHostname !== receipt.hostname ||
      current.providerOrganizationId !== receipt.organizationId ||
      current.providerReceiptGroupName !== receipt.groupName)
  ) {
    return { kind: "receipt_collision" };
  }
  if (
    current.providerDatabaseId === receipt.databaseId &&
    current.providerDatabaseName === receipt.databaseName &&
    current.providerHostname === receipt.hostname &&
    current.providerOrganizationId === receipt.organizationId &&
    current.providerReceiptGroupName === receipt.groupName
  ) {
    return { kind: "already_recorded" };
  }
  return { kind: "stale_claim" };
}

export type TenantOperationResult =
  | {
      kind: "pending" | "failed" | "ready";
      operationId: string;
      generation: number;
      databaseName: string;
    }
  | { kind: "not_found" };

export async function readTenantOperation(
  db: r<Kysely<ControlSchema>>,
  tenantId: string,
): Promise<TenantOperationResult> {
  const row = await db
    .selectFrom("tenant_operations as operation")
    .innerJoin("tenants as tenant", "tenant.tenant_id", "operation.tenant_id")
    .select([
      "operation.operation_id",
      "operation.generation",
      "operation.state",
      "tenant.database_name",
    ])
    .where("operation.tenant_id", "=", tenantId)
    .executeTakeFirst();
  if (row === undefined) return { kind: "not_found" };
  return {
    kind: row.state,
    operationId: row.operation_id,
    generation: row.generation,
    databaseName: row.database_name,
  };
}

export async function recordTenantProvisioningFailure(
  db: wr<Kysely<ControlSchema>>,
  claim: r<TenantProvisioningClaim>,
  errorCode: "database_unavailable" | "migration_failed" | "identity_mismatch",
  now: string,
): Promise<"recorded" | "stale_claim"> {
  const times = claimTimes(now);
  const result = await db
    .updateTable("tenant_operations")
    .set({
      state: "failed",
      error_code: errorCode,
      provision_claim_id: null,
      provision_claim_expires_at: null,
      updated_at: times.now,
    })
    .where("tenant_id", "=", claim.tenantId)
    .where("operation_id", "=", claim.operationId)
    .where("generation", "=", claim.generation)
    .where("state", "=", "pending")
    .where("provision_claim_id", "=", claim.claimId)
    .where("provision_claim_fence", "=", claim.claimFence)
    .where("provision_claim_expires_at", ">", times.now)
    .where("provision_expected_organization_id", "=", claim.organizationId)
    .where("provision_expected_group_name", "=", claim.providerGroupName)
    .where(
      sql<boolean>`EXISTS (
      SELECT 1 FROM paid_groups AS paid_group
      JOIN group_entitlements AS entitlement ON entitlement.group_id = paid_group.id
      JOIN memberships AS owner ON owner.group_id = paid_group.id
      WHERE paid_group.id = tenant_operations.provision_funding_paid_group_id
        AND paid_group.owner_tenant_id = tenant_operations.tenant_id
        AND paid_group.status = 'provisioning'
        AND entitlement.active = 1
        AND owner.tenant_id = tenant_operations.tenant_id
        AND owner.active = 1
        AND owner.role = 'owner'
    )`,
    )
    .executeTakeFirst();
  return result.numUpdatedRows === 1n ? "recorded" : "stale_claim";
}

export async function retryTenantProvisioning(
  db: wr<Kysely<ControlSchema>>,
  tenantId: string,
  operationId: string,
): Promise<TenantOperationResult> {
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      const operation = await trx
        .selectFrom("tenant_operations")
        .select(["generation", "state"])
        .where("tenant_id", "=", tenantId)
        .where("operation_id", "=", operationId)
        .executeTakeFirst();
      if (operation === undefined) return { kind: "not_found" };
      if (operation.state === "failed") {
        await trx
          .updateTable("tenant_operations")
          .set({
            generation: operation.generation + 1,
            state: "pending",
            error_code: null,
            provision_claim_id: null,
            provision_claim_expires_at: null,
            updated_at: new Date().toISOString(),
          })
          .where("tenant_id", "=", tenantId)
          .where("operation_id", "=", operationId)
          .where("generation", "=", operation.generation)
          .execute();
      }
      return readTenantOperation(trx, tenantId);
    });
}

export type TenantActivationResult =
  | { kind: "activated"; groupCount: number }
  | {
      kind:
        | "already_ready"
        | "stale_operation"
        | "ineligible"
        | "identity_mismatch"
        | "schema_not_ready";
    };

export async function hasCurrentTenantManifest(
  db: r<Kysely<TenantSchema>>,
): Promise<boolean> {
  const migrated = await sql<{ name: string }>`SELECT name FROM kysely_migration
    ORDER BY name`.execute(db);
  const expected = [
    "001-foundation",
    "002-tenant-identity",
    "003-replyability",
    "004-source-identity",
    "005-source-message-time",
    "006-memory-calendar",
    "007-processing-outcomes",
    "008-source-time-precision",
    "009-source-change-rejections",
    "010-ingest-fence-claims",
    "011-received-manifests",
    "012-source-revision-claims",
    "013-observed-work-receipts",
    "014-observed-snapshot-context-proofs",
    "015-ingest-fence-terminals",
    "016-admitted-upload-continuations",
  ];
  if (
    migrated.rows.length !== expected.length ||
    migrated.rows.some(
      (row: r<{ name: string }>, index: number) => row.name !== expected[index],
    )
  )
    return false;
  const tables = [
    "worker_fence",
    "source_refs",
    "source_heads",
    "memory_events",
    "memory_citations",
    "memory_supersessions",
    "memory_invalidations",
    "memory_active",
    "processing_receipts",
    "tenant_identity",
    "replyable_messages",
    "source_parent_heads",
    "source_change_intents",
    "calendar_entries",
    "source_change_rejections",
    "ingest_fence_claims",
    "ingest_fence_terminals",
    "received_batches",
    "received_batch_members",
    "received_stage_attempts",
    ...Object.keys(SOURCE_ADMISSION_TABLES),
    ...Object.keys(OBSERVED_WORK_TABLES),
    ...Object.keys(OBSERVED_CONTEXT_PROOF_TABLES),
    ...Object.keys(RECEIVED_CONTINUATION_TABLES),
  ];
  const physical = await sql<{ name: string }>`SELECT name FROM sqlite_master
    WHERE type='table' AND name IN (${sql.join(tables)})`.execute(db);
  if (physical.rows.length !== tables.length) return false;
  const terminals = await sql<{
    name: string;
    sql: string;
  }>`SELECT name,sql FROM sqlite_schema WHERE tbl_name='ingest_fence_terminals' AND sql IS NOT NULL ORDER BY name`.execute(
    db,
  );
  if (
    terminals.rows.length !== 3 ||
    terminals.rows[0]?.sql !== INGEST_FENCE_TERMINALS_SQL ||
    terminals.rows[1]?.sql !== INGEST_FENCE_TERMINALS_IMMUTABLE_SQL ||
    terminals.rows[2]?.sql !== INGEST_FENCE_TERMINALS_DELETE_SQL
  )
    return false;
  const columns = await sql<{
    name: string;
    type: string;
    notnull: number;
    pk: number;
  }>`PRAGMA table_info('ingest_fence_claims')`.execute(db);
  const names = [
    "reservation_id",
    "tenant_id",
    "database_name",
    "resource_payload",
    "generation",
    "recorded_at",
  ];
  if (
    columns.rows.length !== names.length ||
    columns.rows.some(
      (
        column: r<{ name: string; type: string; notnull: number; pk: number }>,
        index: number,
      ) =>
        column.name !== names[index] ||
        column.type !== (index === 4 ? "INTEGER" : "TEXT") ||
        column.notnull !== 1 ||
        column.pk !== (index === 0 ? 1 : 0),
    )
  )
    return false;
  const unique = await sql<{ count: number }>`SELECT count(*) AS count FROM (
    SELECT indexes.name FROM pragma_index_list('ingest_fence_claims') AS indexes
    JOIN pragma_index_info(indexes.name) AS columns
    WHERE indexes."unique"=1 GROUP BY indexes.name
    HAVING count(*)=1 AND max(columns.name)='generation'
  )`.execute(db);
  if (unique.rows[0]?.count !== 1) return false;
  const definitions = [
    { table: "received_batches", definition: RECEIVED_BATCHES_SQL },
    { table: "received_batch_members", definition: RECEIVED_BATCH_MEMBERS_SQL },
    {
      table: "received_stage_attempts",
      definition: RECEIVED_STAGE_ATTEMPTS_SQL,
    },
  ];
  for (const expected of definitions) {
    const actual = await sql<{
      sql: string;
    }>`SELECT sql FROM sqlite_master WHERE type='table' AND name=${expected.table}`.execute(
      db,
    );
    if (
      actual.rows.length !== 1 ||
      actual.rows[0]?.sql.replace(/\s+/gu, " ").trim() !==
        expected.definition.replace(/\s+/gu, " ").trim()
    )
      return false;
    const trigger = await sql<{
      sql: string;
    }>`SELECT sql FROM sqlite_master WHERE type='trigger' AND name=${`${expected.table}_immutable`}`.execute(
      db,
    );
    const expectedTrigger = `CREATE TRIGGER "${expected.table}_immutable" BEFORE UPDATE ON "${expected.table}" BEGIN SELECT RAISE(ABORT,'Received manifests are immutable'); END`;
    if (
      trigger.rows.length !== 1 ||
      trigger.rows[0]?.sql.replace(/\s+/gu, " ").trim() !== expectedTrigger
    )
      return false;
  }
  for (const [table, definition] of Object.entries(SOURCE_ADMISSION_TABLES)) {
    const actual = await sql<{
      sql: string;
    }>`SELECT sql FROM sqlite_master WHERE type='table' AND name=${table}`.execute(
      db,
    );
    const trigger = await sql<{
      sql: string;
    }>`SELECT sql FROM sqlite_master WHERE type='trigger' AND name=${`${table}_immutable`}`.execute(
      db,
    );
    const expectedTrigger = `CREATE TRIGGER "${table}_immutable" BEFORE UPDATE ON "${table}" BEGIN SELECT RAISE(ABORT,'Source admission history is immutable'); END`;
    if (
      actual.rows.length !== 1 ||
      actual.rows[0]?.sql.replace(/\s+/gu, " ").trim() !==
        definition.replace(/\s+/gu, " ").trim() ||
      trigger.rows.length !== 1 ||
      trigger.rows[0]?.sql.replace(/\s+/gu, " ").trim() !== expectedTrigger
    )
      return false;
  }
  for (const [table, definition] of Object.entries({
    ...OBSERVED_WORK_TABLES,
    ...OBSERVED_CONTEXT_PROOF_TABLES,
    ...RECEIVED_CONTINUATION_TABLES,
  })) {
    const actual = await sql<{
      sql: string;
    }>`SELECT sql FROM sqlite_master WHERE type='table' AND name=${table}`.execute(
      db,
    );
    const triggerName =
      table === "extraction_attempts" || table === "classification_attempts"
        ? `${table}_settlement`
        : `${table}_immutable`;
    const expectedTrigger =
      table === "extraction_attempts" || table === "classification_attempts"
        ? OBSERVED_ATTEMPT_TRIGGERS[table]
        : Object.hasOwn(RECEIVED_CONTINUATION_TABLES, table)
          ? `CREATE TRIGGER "${table}_immutable" BEFORE UPDATE ON "${table}" BEGIN SELECT RAISE(ABORT,'Admitted continuation history is immutable'); END`
          : `CREATE TRIGGER "${table}_immutable" BEFORE UPDATE ON "${table}" BEGIN SELECT RAISE(ABORT,'Observed work history is immutable'); END`;
    const trigger = await sql<{
      sql: string;
    }>`SELECT sql FROM sqlite_master WHERE type='trigger' AND name=${triggerName}`.execute(
      db,
    );
    if (
      actual.rows.length !== 1 ||
      trigger.rows.length !== 1 ||
      actual.rows[0]?.sql.replace(/\s+/gu, " ").trim() !==
        definition.replace(/\s+/gu, " ").trim() ||
      trigger.rows[0]?.sql.replace(/\s+/gu, " ").trim() !==
        expectedTrigger.replace(/\s+/gu, " ").trim()
    )
      return false;
  }
  for (const expected of [
    ...OBSERVED_CONTEXT_PROOF_INDEXES,
    {
      name: "processing_receipts_observed_outcome",
      table: "processing_receipts",
      columns: ["receipt_id", "job_key", "outcome"],
    },
    {
      name: "source_admission_observations_observed_member",
      table: "source_admission_observations",
      columns: [
        "operation_id",
        "tenant_id",
        "database_name",
        "batch_id",
        "member_index",
        "claim_id",
      ],
    },
  ]) {
    const columns = await sql<{
      name: string;
    }>`SELECT name FROM pragma_index_info(${expected.name}) ORDER BY seqno`.execute(
      db,
    );
    const indexes = await sql<{
      count: number;
    }>`SELECT count(*) AS count FROM pragma_index_list(${expected.table}) WHERE name=${expected.name} AND "unique"=1 AND partial=0`.execute(
      db,
    );
    if (
      indexes.rows[0]?.count !== 1 ||
      JSON.stringify(
        columns.rows.map((row: r<{ name: string }>) => row.name),
      ) !== JSON.stringify(expected.columns)
    )
      return false;
  }
  const conflictIndex = await sql<{
    name: string;
  }>`SELECT name FROM pragma_index_info('source_admission_conflicts_claim') ORDER BY seqno`.execute(
    db,
  );
  if (
    JSON.stringify(
      conflictIndex.rows.map((row: r<{ name: string }>) => row.name),
    ) !== JSON.stringify(["tenant_id", "database_name", "claim_id"])
  )
    return false;
  const parentColumns = await sql<{
    name: string;
  }>`SELECT name FROM pragma_index_info('ingest_fence_claims_received_parent') ORDER BY seqno`.execute(
    db,
  );
  const parentNames = [
    "reservation_id",
    "tenant_id",
    "database_name",
    "resource_payload",
    "generation",
  ];
  const parentIndex = await sql<{
    count: number;
  }>`SELECT count(*) AS count FROM pragma_index_list('ingest_fence_claims') WHERE name='ingest_fence_claims_received_parent' AND "unique"=1 AND partial=0`.execute(
    db,
  );
  return (
    parentIndex.rows[0]?.count === 1 &&
    parentColumns.rows.length === parentNames.length &&
    parentColumns.rows.every(
      (row: r<{ name: string }>, index: number) =>
        row.name === parentNames[index],
    )
  );
}

export async function advanceLocalTenantSchema16(
  controlDb: wr<Kysely<ControlSchema>>,
  tenantDb: r<Kysely<TenantSchema>>,
  expected: r<{
    tenantId: string;
    databaseName: string;
    oldRegistryDigest: string;
    newRegistryDigest: string;
  }>,
): Promise<void> {
  const identity = await tenantDb
    .selectFrom("tenant_identity")
    .select(["tenant_id", "database_name"])
    .where("id", "=", 1)
    .executeTakeFirst();
  if (
    identity?.tenant_id !== expected.tenantId ||
    identity.database_name !== expected.databaseName ||
    !(await hasCurrentTenantManifest(tenantDb))
  )
    throw new Error("Local tenant schema identity or manifest mismatch");
  await controlDb
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      const registry = await trx
        .selectFrom("tenants as tenant")
        .innerJoin(
          "tenant_operations as operation",
          "operation.tenant_id",
          "tenant.tenant_id",
        )
        .selectAll("operation")
        .select([
          "tenant.database_name",
          "tenant.ready",
          "tenant.schema_version",
        ])
        .where("tenant.tenant_id", "=", expected.tenantId)
        .executeTakeFirst();
      if (
        registry === undefined ||
        registry.tenant_id !== expected.tenantId ||
        registry.database_name !== expected.databaseName ||
        registry.ready !== 1 ||
        registry.state !== "ready" ||
        registry.schema_version !== 15 ||
        createHash("sha256").update(JSON.stringify(registry)).digest("hex") !==
          expected.oldRegistryDigest
      )
        throw new Error("Local tenant schema registry changed");
      const changed = await trx
        .updateTable("tenants")
        .set({ schema_version: 16 })
        .where("tenant_id", "=", expected.tenantId)
        .where("database_name", "=", expected.databaseName)
        .where("ready", "=", 1)
        .where("schema_version", "=", 15)
        .executeTakeFirst();
      if (changed.numUpdatedRows !== 1n)
        throw new Error("Local tenant schema registry transition failed");
      const updated = await trx
        .selectFrom("tenants as tenant")
        .innerJoin(
          "tenant_operations as operation",
          "operation.tenant_id",
          "tenant.tenant_id",
        )
        .selectAll("operation")
        .select([
          "tenant.database_name",
          "tenant.ready",
          "tenant.schema_version",
        ])
        .where("tenant.tenant_id", "=", expected.tenantId)
        .executeTakeFirst();
      if (
        updated === undefined ||
        createHash("sha256").update(JSON.stringify(updated)).digest("hex") !==
          expected.newRegistryDigest
      )
        throw new Error("Local tenant schema registry result mismatch");
    });
}

export async function confirmTenantReady(
  controlDb: wr<Kysely<ControlSchema>>,
  tenantDb: r<Kysely<TenantSchema>>,
  claim: r<TenantProvisioningClaim>,
  now: string,
): Promise<TenantActivationResult> {
  const times = claimTimes(now);
  const identity = await tenantDb
    .selectFrom("tenant_identity")
    .select(["tenant_id", "database_name"])
    .where("id", "=", 1)
    .executeTakeFirst();
  if (
    identity?.tenant_id !== claim.tenantId ||
    identity.database_name !== claim.databaseName
  ) {
    return { kind: "identity_mismatch" };
  }
  if (!(await hasCurrentTenantManifest(tenantDb))) {
    return { kind: "schema_not_ready" };
  }

  return controlDb
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      const current = await trx
        .selectFrom("tenant_operations")
        .select([
          "operation_id",
          "generation",
          "state",
          "provision_claim_id",
          "provision_claim_fence",
          "provision_claim_expires_at",
          "provision_expected_organization_id",
          "provision_expected_group_name",
          "provision_funding_paid_group_id",
          "provision_provider_database_id",
          "provision_provider_database_name",
          "provision_provider_hostname",
          "provision_provider_organization_id",
          "provision_provider_group_name",
        ])
        .where("tenant_id", "=", claim.tenantId)
        .executeTakeFirst();
      if (
        current?.operation_id !== claim.operationId ||
        current.generation !== claim.generation ||
        current.state !== "pending" ||
        current.provision_claim_id !== claim.claimId ||
        current.provision_claim_fence !== claim.claimFence ||
        current.provision_claim_expires_at === null ||
        current.provision_claim_expires_at <= times.now ||
        current.provision_expected_organization_id !== claim.organizationId ||
        current.provision_expected_group_name !== claim.providerGroupName ||
        current.provision_funding_paid_group_id !== claim.fundingPaidGroupId ||
        current.provision_provider_database_id === null ||
        current.provision_provider_database_id !== claim.providerDatabaseId ||
        current.provision_provider_database_name !== claim.databaseName ||
        current.provision_provider_hostname !== claim.providerHostname ||
        current.provision_provider_organization_id !== claim.organizationId ||
        current.provision_provider_group_name !== claim.providerGroupName
      ) {
        return { kind: "stale_operation" };
      }
      const tenant = await trx
        .selectFrom("tenants")
        .select(["database_name", "ready"])
        .where("tenant_id", "=", claim.tenantId)
        .executeTakeFirst();
      if (
        tenant?.database_name !== identity.database_name ||
        tenant.ready !== 0
      ) {
        return { kind: "stale_operation" };
      }
      const eligible = await trx
        .selectFrom("paid_groups")
        .innerJoin(
          "group_entitlements",
          "group_entitlements.group_id",
          "paid_groups.id",
        )
        .innerJoin("memberships", "memberships.group_id", "paid_groups.id")
        .select("paid_groups.id")
        .where("paid_groups.id", "=", claim.fundingPaidGroupId)
        .where("paid_groups.owner_tenant_id", "=", claim.tenantId)
        .where("paid_groups.status", "=", "provisioning")
        .where("group_entitlements.active", "=", 1)
        .where("memberships.tenant_id", "=", claim.tenantId)
        .where("memberships.active", "=", 1)
        .where("memberships.role", "=", "owner")
        .executeTakeFirst();
      if (eligible === undefined) return { kind: "ineligible" };
      await trx
        .updateTable("tenants")
        .set({
          ready: 1,
          schema_version: TENANT_SCHEMA_VERSION,
          updated_at: times.now,
        })
        .where("tenant_id", "=", claim.tenantId)
        .execute();
      await trx
        .updateTable("tenant_operations")
        .set({
          state: "ready",
          error_code: null,
          provision_claim_id: null,
          provision_claim_expires_at: null,
          updated_at: times.now,
        })
        .where("tenant_id", "=", claim.tenantId)
        .execute();

      const waiting = await trx
        .selectFrom("paid_groups as paid_group")
        .innerJoin(
          "group_entitlements as entitlement",
          "entitlement.group_id",
          "paid_group.id",
        )
        .innerJoin("memberships as owner", "owner.group_id", "paid_group.id")
        .select("paid_group.id")
        .where("paid_group.owner_tenant_id", "=", claim.tenantId)
        .where("paid_group.status", "=", "provisioning")
        .where("entitlement.active", "=", 1)
        .where("owner.tenant_id", "=", claim.tenantId)
        .where("owner.active", "=", 1)
        .where("owner.role", "=", "owner")
        .execute();
      for (const group of waiting) {
        await trx
          .updateTable("paid_groups")
          .set({
            status: "active",
            access_revision: sql<number>`access_revision + 1`,
          })
          .where("id", "=", group.id)
          .where("status", "=", "provisioning")
          .execute();
      }
      const assignedGroups = await trx
        .selectFrom("chat_assignments as assignment")
        .innerJoin(
          "paid_groups as paid_group",
          "paid_group.id",
          "assignment.group_id",
        )
        .select("assignment.group_id")
        .distinct()
        .where("assignment.owner_tenant_id", "=", claim.tenantId)
        .where("assignment.active", "=", 1)
        .where("paid_group.status", "=", "active")
        .execute();
      for (const group of assignedGroups) {
        await advanceGroupAccess(trx, group.group_id);
      }
      return { kind: "activated", groupCount: waiting.length };
    });
}
