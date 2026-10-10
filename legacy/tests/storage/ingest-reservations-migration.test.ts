import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { Migrator, sql, type Kysely, type Migration } from "kysely";

import { controlFoundationMigration } from "../../packages/storage/migrations/control/001-foundation.js";
import { controlGroupDomainMigration } from "../../packages/storage/migrations/control/002-group-domain.js";
import { controlBetterAuthMigration } from "../../packages/storage/migrations/control/003-better-auth.js";
import { controlTenantProvisioningMigration } from "../../packages/storage/migrations/control/004-tenant-provisioning.js";
import { controlProvisioningClaimMigration } from "../../packages/storage/migrations/control/005-provisioning-claim.js";
import { controlSuggestionPublicationMigration } from "../../packages/storage/migrations/control/006-suggestion-publication.js";
import { controlSourceCacheBarrierMigration } from "../../packages/storage/migrations/control/007-source-cache-barrier.js";
import { controlIngestDevicesMigration } from "../../packages/storage/migrations/control/008-ingest-devices.js";
import { controlSourceTimePrecisionMigration } from "../../packages/storage/migrations/control/009-source-time-precision.js";
import { controlSourceLinksMigration } from "../../packages/storage/migrations/control/010-source-links.js";
import { controlSourceCacheRejectionMigration } from "../../packages/storage/migrations/control/011-source-cache-rejection.js";
import { controlIngestReservationsMigration } from "../../packages/storage/migrations/control/012-ingest-reservations.js";
import { tenantFoundation } from "../../packages/storage/migrations/tenant/001-foundation.js";
import { tenantIdentityMigration } from "../../packages/storage/migrations/tenant/002-tenant-identity.js";
import { tenantReplyabilityMigration } from "../../packages/storage/migrations/tenant/003-replyability.js";
import { tenantSourceIdentityMigration } from "../../packages/storage/migrations/tenant/004-source-identity.js";
import { tenantSourceMessageTimeMigration } from "../../packages/storage/migrations/tenant/005-source-message-time.js";
import { tenantMemoryCalendarMigration } from "../../packages/storage/migrations/tenant/006-memory-calendar.js";
import { tenantProcessingOutcomesMigration } from "../../packages/storage/migrations/tenant/007-processing-outcomes.js";
import { tenantSourceTimePrecisionMigration } from "../../packages/storage/migrations/tenant/008-source-time-precision.js";
import { tenantSourceChangeRejectionsMigration } from "../../packages/storage/migrations/tenant/009-source-change-rejections.js";
import { tenantIngestFenceClaimsMigration } from "../../packages/storage/migrations/tenant/010-ingest-fence-claims.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";

const controlDbList: Kysely<ControlSchema>[] = [];
const tenantDbList: Kysely<TenantSchema>[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const db of [...controlDbList, ...tenantDbList]) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  controlDbList.length = 0;
  tenantDbList.length = 0;
  directories.length = 0;
});

async function tempDir(prefix: r<string>): Promise<string> {
  const directory = await makeTempDir(prefix);
  directories.push(directory);
  return directory;
}

const control011: Record<string, Migration> = {
  "001-foundation": controlFoundationMigration,
  "002-group-domain": controlGroupDomainMigration,
  "003-better-auth": controlBetterAuthMigration,
  "004-tenant-provisioning": controlTenantProvisioningMigration,
  "005-provisioning-claim": controlProvisioningClaimMigration,
  "006-suggestion-publication": controlSuggestionPublicationMigration,
  "007-source-cache-barrier": controlSourceCacheBarrierMigration,
  "008-ingest-devices": controlIngestDevicesMigration,
  "009-source-time-precision": controlSourceTimePrecisionMigration,
  "010-source-links": controlSourceLinksMigration,
  "011-source-cache-rejection": controlSourceCacheRejectionMigration,
};
const control012: Record<string, Migration> = {
  ...control011,
  "012-ingest-reservations": controlIngestReservationsMigration,
};
const tenant009: Record<string, Migration> = {
  "001-foundation": tenantFoundation,
  "002-tenant-identity": tenantIdentityMigration,
  "003-replyability": tenantReplyabilityMigration,
  "004-source-identity": tenantSourceIdentityMigration,
  "005-source-message-time": tenantSourceMessageTimeMigration,
  "006-memory-calendar": tenantMemoryCalendarMigration,
  "007-processing-outcomes": tenantProcessingOutcomesMigration,
  "008-source-time-precision": tenantSourceTimePrecisionMigration,
  "009-source-change-rejections": tenantSourceChangeRejectionsMigration,
};
const tenant010: Record<string, Migration> = {
  ...tenant009,
  "010-ingest-fence-claims": tenantIngestFenceClaimsMigration,
};

async function migrateToLatest<T>(
  db: wr<Kysely<T>>,
  migrations: r<Record<string, Migration>>,
): Promise<void> {
  const result = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return migrations;
      },
    },
  }).migrateToLatest();
  if (result.error !== undefined) throw result.error;
}

async function migrateDown<T>(
  db: wr<Kysely<T>>,
  migrations: r<Record<string, Migration>>,
): Promise<void> {
  const result = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return migrations;
      },
    },
  }).migrateDown();
  if (result.error !== undefined) throw result.error;
}

test("physical 011 to 012 and 009 to 010 migrations preserve existing rows and begin with no ingest inventory", async () => {
  const control = await openControlDatabase(
    `file:${join(await tempDir("telephone-ingest-migration-control-"), "control.db")}`,
  );
  const tenant = await openTenantDatabase(
    `file:${join(await tempDir("telephone-ingest-migration-tenant-"), "tenant.db")}`,
  );
  controlDbList.push(control);
  tenantDbList.push(tenant);
  await migrateToLatest(control, control011);
  await migrateToLatest(tenant, tenant009);
  const timestamp = "2026-10-02T01:23:45.123456789Z";
  await sql`INSERT INTO tenants (tenant_id, database_name, schema_version, ready, updated_at)
    VALUES ('owner-a', 'owner-a-db', 9, 1, ${timestamp})`.execute(control);
  await sql`INSERT INTO source_cache_barriers
    (owner_tenant_id, operation_id, chat_key, operation_payload, state, prepared_at, settled_at)
    VALUES ('owner-a', 'cache-op', 'chat-a', '{"keep":true}', 'settled', ${timestamp}, ${timestamp})`.execute(
    control,
  );
  await sql`INSERT INTO source_change_rejections
    (id, operation_payload, original_message_at_exact, reason, created_at)
    VALUES ('rejection-a', '{"keep":true}', ${timestamp}, 'head_conflict', ${timestamp})`.execute(
    tenant,
  );
  const oldControlRows = await sql`SELECT * FROM tenants`.execute(control);
  const oldBarrierRows = await sql`SELECT * FROM source_cache_barriers`.execute(
    control,
  );
  const oldTenantRows =
    await sql`SELECT * FROM source_change_rejections`.execute(tenant);
  const oldControlHistory =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      control,
    );
  const oldTenantHistory =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      tenant,
    );

  await migrateToLatest(control, control012);
  await migrateToLatest(tenant, tenant010);
  expect((await sql`SELECT * FROM tenants`.execute(control)).rows).toEqual(
    oldControlRows.rows,
  );
  expect(
    (await sql`SELECT * FROM source_cache_barriers`.execute(control)).rows,
  ).toEqual(oldBarrierRows.rows);
  expect(
    (await sql`SELECT * FROM source_change_rejections`.execute(tenant)).rows,
  ).toEqual(oldTenantRows.rows);
  for (const table of [
    "ingest_worker_slots",
    "ingest_reservations",
    "ingest_reservation_requests",
    "ingest_tickets",
    "ingest_stage_admissions",
  ]) {
    expect(
      (await sql`SELECT * FROM ${sql.table(table)}`.execute(control)).rows,
    ).toEqual([]);
  }
  expect(
    (await sql`SELECT * FROM ingest_fence_claims`.execute(tenant)).rows,
  ).toEqual([]);
  expect((await sql`PRAGMA foreign_key_check`.execute(control)).rows).toEqual(
    [],
  );
  expect((await sql`PRAGMA foreign_key_check`.execute(tenant)).rows).toEqual(
    [],
  );
  const controlHistory =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      control,
    );
  const tenantHistory =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      tenant,
    );
  expect(controlHistory.rows.slice(0, oldControlHistory.rows.length)).toEqual(
    oldControlHistory.rows,
  );
  expect(tenantHistory.rows.slice(0, oldTenantHistory.rows.length)).toEqual(
    oldTenantHistory.rows,
  );

  await sql`INSERT INTO ingest_worker_slots
    (id, worker_id, machine_id, volume_id, resource_generation, worker_origin, wss_path,
     lifecycle_authority_id, clean_receipt_id, verified_at, credential_digest, state)
    VALUES ('slot-a', 'worker-a', 'machine-a', 'volume-a', 1, 'https://worker.example',
      '/ingest', 'authority-a', 'receipt-a', ${timestamp}, ${"a".repeat(64)}, 'available')`.execute(
    control,
  );
  await sql`INSERT INTO ingest_reservations
    (id, tenant_id, slot_id, resource_payload, state, worker_fence, created_at, expires_at,
     activation_receipt)
    VALUES ('reservation-a', 'owner-a', 'slot-a', '{"worker":"worker-a"}', 'active',
      1, ${timestamp}, ${timestamp}, 'activation-a')`.execute(control);
  await sql`INSERT INTO ingest_fence_claims
    (reservation_id, tenant_id, database_name, resource_payload, generation, recorded_at)
    VALUES ('reservation-a', 'owner-a', 'owner-a-db', '{"slot":"slot-a"}', 1, ${timestamp})`.execute(
    tenant,
  );
  const controlSchema =
    await sql`SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'ingest_%' ORDER BY type, name`.execute(
      control,
    );
  const tenantSchema =
    await sql`SELECT type, name, sql FROM sqlite_master WHERE name = 'ingest_fence_claims'`.execute(
      tenant,
    );
  const controlHistoryBeforeDown =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      control,
    );
  const tenantHistoryBeforeDown =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      tenant,
    );
  await expect(migrateDown(control, control012)).rejects.toThrow(
    "Cannot remove captured ingest authority",
  );
  await expect(migrateDown(tenant, tenant010)).rejects.toThrow(
    "Cannot remove captured ingest fences",
  );
  expect(
    (
      await sql`SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'ingest_%' ORDER BY type, name`.execute(
        control,
      )
    ).rows,
  ).toEqual(controlSchema.rows);
  expect(
    (
      await sql`SELECT type, name, sql FROM sqlite_master WHERE name = 'ingest_fence_claims'`.execute(
        tenant,
      )
    ).rows,
  ).toEqual(tenantSchema.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        control,
      )
    ).rows,
  ).toEqual(controlHistoryBeforeDown.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        tenant,
      )
    ).rows,
  ).toEqual(tenantHistoryBeforeDown.rows);
});

test("control 012 rolls back earlier DDL and migration history when a later table already exists", async () => {
  const db = await openControlDatabase(
    `file:${join(await tempDir("telephone-ingest-migration-rollback-"), "control.db")}`,
  );
  controlDbList.push(db);
  await migrateToLatest(db, control011);
  await sql`CREATE TABLE ingest_tickets (existing_marker TEXT NOT NULL)`.execute(
    db,
  );
  const schemaBefore =
    await sql`SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'ingest_%' ORDER BY type, name`.execute(
      db,
    );
  const historyBefore =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );
  await expect(migrateToLatest(db, control012)).rejects.toThrow();
  expect(
    (
      await sql`SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'ingest_%' ORDER BY type, name`.execute(
        db,
      )
    ).rows,
  ).toEqual(schemaBefore.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(historyBefore.rows);
});
