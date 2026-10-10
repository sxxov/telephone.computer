import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { Migrator, sql, type Kysely, type Migration } from "kysely";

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
import { tenantReceivedManifestsMigration } from "../../packages/storage/migrations/tenant/011-received-manifests.js";
import {
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";

const databases: Kysely<TenantSchema>[] = [];
const directories: string[] = [];
const recordedAt = "2026-10-02T00:00:00.000Z";
const digest = "a".repeat(64);

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  databases.length = 0;
  directories.length = 0;
});

async function tempDir(): Promise<string> {
  const directory = await makeTempDir("telephone-received-manifest-migration-");
  directories.push(directory);
  return directory;
}

const tenantThrough010: Record<string, Migration> = {
  "001-foundation": tenantFoundation,
  "002-tenant-identity": tenantIdentityMigration,
  "003-replyability": tenantReplyabilityMigration,
  "004-source-identity": tenantSourceIdentityMigration,
  "005-source-message-time": tenantSourceMessageTimeMigration,
  "006-memory-calendar": tenantMemoryCalendarMigration,
  "007-processing-outcomes": tenantProcessingOutcomesMigration,
  "008-source-time-precision": tenantSourceTimePrecisionMigration,
  "009-source-change-rejections": tenantSourceChangeRejectionsMigration,
  "010-ingest-fence-claims": tenantIngestFenceClaimsMigration,
};

const tenantThrough011: Record<string, Migration> = {
  ...tenantThrough010,
  "011-received-manifests": tenantReceivedManifestsMigration,
};

async function migrate(
  db: wr<Kysely<TenantSchema>>,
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

async function migrateDown(
  db: wr<Kysely<TenantSchema>>,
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

async function openTenant(): Promise<Kysely<TenantSchema>> {
  const db = await openTenantDatabase(`file:${join(await tempDir(), "tenant.db")}`);
  databases.push(db);
  return db;
}

async function seed010(db: wr<Kysely<TenantSchema>>): Promise<void> {
  await migrate(db, tenantThrough010);
  await sql`INSERT INTO tenant_identity (tenant_id, database_name, created_at)
    VALUES ('tenant-a', 'tenant-a-db', ${recordedAt})`.execute(db);
  await sql`INSERT INTO ingest_fence_claims
    (reservation_id, tenant_id, database_name, resource_payload, generation, recorded_at)
    VALUES ('reservation-a', 'tenant-a', 'tenant-a-db', '{"slot":"a"}', 1, ${recordedAt})`.execute(
    db,
  );
  await sql`INSERT INTO source_change_rejections
    (id, operation_payload, original_message_at_exact, reason, created_at)
    VALUES ('rejection-a', '{"preserve":true}', NULL, 'head_conflict', ${recordedAt})`.execute(
    db,
  );
}

async function insertBatch(db: wr<Kysely<TenantSchema>>): Promise<void> {
  await sql`INSERT INTO received_batches
    (batch_id, tenant_id, database_name, reservation_id, resource_payload,
     worker_fence, scope_payload, scope_id, window_id, window_after,
     window_through, window_identity_digest, subset_after, subset_through,
     encoder_version, body_sha256, body_bytes, observation_count, lease_id,
     lease_generation, recorded_at)
    VALUES ('batch-a', 'tenant-a', 'tenant-a-db', 'reservation-a', '{"slot":"a"}',
      1, '{"scope":"exact"}', '1', '2', '0', '2', ${digest}, '1', '2',
      1, ${digest}, 128, 1, 'lease-a', 0, ${recordedAt})`.execute(db);
  await sql`INSERT INTO received_batch_members
    (tenant_id, database_name, batch_id, member_index, sequence, kind, event_id,
     source_payload, observed_at, source_timestamp, original_message_at)
    VALUES ('tenant-a', 'tenant-a-db', 'batch-a', 0, '1', 'message', 'event-a',
      '{"network":"whatsapp","messageId":"message-a"}', ${recordedAt},
      ${recordedAt}, ${recordedAt})`.execute(db);
  await sql`INSERT INTO received_stage_attempts
    (claim_id, tenant_id, database_name, batch_id, grant_id, socket_id,
     operation_id, grant_payload, declaration_payload, recorded_at)
    VALUES ('claim-a', 'tenant-a', 'tenant-a-db', 'batch-a', 'grant-a',
      'socket-a', 'operation-a', '{"grant":"exact"}',
      '{"declaration":"exact"}', ${recordedAt})`.execute(db);
}

async function schemaSnapshot(db: wr<Kysely<TenantSchema>>) {
  return {
    objects: await sql`SELECT type, name, tbl_name, sql FROM sqlite_master
      WHERE name LIKE 'received_%' OR name = 'ingest_fence_claims_received_parent'
      ORDER BY type, name`.execute(db),
    batch: await sql`SELECT * FROM received_batches ORDER BY batch_id`.execute(
      db,
    ),
    members: await sql`SELECT * FROM received_batch_members
      ORDER BY batch_id, member_index`.execute(db),
    attempts: await sql`SELECT * FROM received_stage_attempts
      ORDER BY claim_id`.execute(db),
    history: await sql`SELECT name, timestamp FROM kysely_migration
      ORDER BY name`.execute(db),
  };
}

test("tenant 011 preserves tenant 010 state and installs the physical received-manifest schema", async () => {
  const db = await openTenant();
  await seed010(db);
  const claimsBefore = await sql`SELECT * FROM ingest_fence_claims`.execute(db);
  const rejectionsBefore =
    await sql`SELECT * FROM source_change_rejections`.execute(db);
  const historyBefore = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration
    ORDER BY name`.execute(db);

  await migrate(db, tenantThrough011);

  expect(
    (await sql`SELECT * FROM ingest_fence_claims`.execute(db)).rows,
  ).toEqual(claimsBefore.rows);
  expect(
    (await sql`SELECT * FROM source_change_rejections`.execute(db)).rows,
  ).toEqual(rejectionsBefore.rows);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  for (const table of [
    "received_batches",
    "received_batch_members",
    "received_stage_attempts",
  ]) {
    expect(
      (await sql`SELECT * FROM ${sql.table(table)}`.execute(db)).rows,
    ).toEqual([]);
  }
  const historyAfter = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration
    ORDER BY name`.execute(db);
  expect(historyAfter.rows.slice(0, historyBefore.rows.length)).toEqual(
    historyBefore.rows,
  );
  expect(historyAfter.rows.at(-1)?.name).toBe("011-received-manifests");
  expect(
    (
      await sql`SELECT name FROM sqlite_master WHERE type = 'index'
        AND name = 'ingest_fence_claims_received_parent'`.execute(db)
    ).rows,
  ).toHaveLength(1);
  expect(
    (
      await sql<{
        name: string;
      }>`SELECT name FROM sqlite_master WHERE type = 'trigger'
        AND name IN ('received_batches_immutable', 'received_batch_members_immutable',
                     'received_stage_attempts_immutable') ORDER BY name`.execute(
        db,
      )
    ).rows.map((row: r<{ name: string }>) => row.name),
  ).toEqual([
    "received_batch_members_immutable",
    "received_batches_immutable",
    "received_stage_attempts_immutable",
  ]);
  expect(
    (
      await sql<{
        table: string;
      }>`PRAGMA foreign_key_list(received_batches)`.execute(db)
    ).rows.map((row: r<{ table: string }>) => row.table),
  ).toContain("ingest_fence_claims");
  expect(
    (
      await sql<{
        table: string;
      }>`PRAGMA foreign_key_list(received_batch_members)`.execute(db)
    ).rows.map((row: r<{ table: string }>) => row.table),
  ).toContain("received_batches");
  expect(
    (
      await sql<{
        table: string;
      }>`PRAGMA foreign_key_list(received_stage_attempts)`.execute(db)
    ).rows.map((row: r<{ table: string }>) => row.table),
  ).toContain("received_batches");

  await insertBatch(db);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  await expect(
    sql`UPDATE received_batches SET recorded_at = ${recordedAt}
      WHERE batch_id = 'batch-a'`.execute(db),
  ).rejects.toThrow("Received manifests are immutable");
  await expect(
    sql`UPDATE received_batch_members SET event_id = 'changed'
      WHERE batch_id = 'batch-a'`.execute(db),
  ).rejects.toThrow("Received manifests are immutable");
  await expect(
    sql`UPDATE received_stage_attempts SET socket_id = 'changed'
      WHERE claim_id = 'claim-a'`.execute(db),
  ).rejects.toThrow("Received manifests are immutable");
});

test("tenant 011 physical constraints bind batches, ordered members, and attempts", async () => {
  const db = await openTenant();
  await seed010(db);
  await migrate(db, tenantThrough011);
  await insertBatch(db);

  await expect(
    sql`INSERT INTO received_batches
      (batch_id, tenant_id, database_name, reservation_id, resource_payload,
       worker_fence, scope_payload, scope_id, window_id, window_after,
       window_through, window_identity_digest, subset_after, subset_through,
       encoder_version, body_sha256, body_bytes, observation_count, lease_id,
       lease_generation, recorded_at)
      VALUES ('bad-sha', 'tenant-a', 'tenant-a-db', 'reservation-a', '{"slot":"a"}',
       1, '{}', '1', '2', '0', '2', 'BAD', '1', '2', 1, ${digest}, 128, 1,
       'lease-b', 0, ${recordedAt})`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO received_batches
      (batch_id, tenant_id, database_name, reservation_id, resource_payload,
       worker_fence, scope_payload, scope_id, window_id, window_after,
       window_through, window_identity_digest, subset_after, subset_through,
       encoder_version, body_sha256, body_bytes, observation_count, lease_id,
       lease_generation, recorded_at)
      VALUES ('oversized-body', 'tenant-a', 'tenant-a-db', 'reservation-a', '{"slot":"a"}',
       1, '{}', '1', '2', '0', '2', ${digest}, '1', '2', 1, ${digest},
       1048577, 1, 'lease-b', 0, ${recordedAt})`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO received_batches
      (batch_id, tenant_id, database_name, reservation_id, resource_payload,
       worker_fence, scope_payload, scope_id, window_id, window_after,
       window_through, window_identity_digest, subset_after, subset_through,
       encoder_version, body_sha256, body_bytes, observation_count, lease_id,
       lease_generation, recorded_at)
      VALUES ('zero-members', 'tenant-a', 'tenant-a-db', 'reservation-a', '{"slot":"a"}',
       1, '{}', '1', '2', '0', '2', ${digest}, '1', '2', 1, ${digest}, 128, 0,
       'lease-b', 0, ${recordedAt})`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO received_batches
      (batch_id, tenant_id, database_name, reservation_id, resource_payload,
       worker_fence, scope_payload, scope_id, window_id, window_after,
       window_through, window_identity_digest, subset_after, subset_through,
       encoder_version, body_sha256, body_bytes, observation_count, lease_id,
       lease_generation, recorded_at)
      VALUES ('negative-generation', 'tenant-a', 'tenant-a-db', 'reservation-a', '{"slot":"a"}',
       1, '{}', '1', '2', '0', '2', ${digest}, '1', '2', 1, ${digest}, 128, 1,
       'lease-b', -1, ${recordedAt})`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO received_batch_members
      (tenant_id, database_name, batch_id, member_index, sequence, kind, event_id,
       source_payload, observed_at, source_timestamp, original_message_at)
      VALUES ('tenant-a', 'tenant-a-db', 'batch-a', 1, '1', 'edit', 'event-b',
       '{}', NULL, NULL, NULL)`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO received_batch_members
      (tenant_id, database_name, batch_id, member_index, sequence, kind, event_id,
       source_payload, observed_at, source_timestamp, original_message_at)
      VALUES ('tenant-a', 'tenant-a-db', 'batch-a', 1, '12345678901234567890',
       'edit', 'event-long-sequence', '{}', NULL, NULL, NULL)`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO received_batch_members
      (tenant_id, database_name, batch_id, member_index, sequence, kind, event_id,
       source_payload, observed_at, source_timestamp, original_message_at)
      VALUES ('tenant-a', 'tenant-a-db', 'batch-a', 1, '2', 'edit', 'bad-time',
       '{}', 'x', NULL, NULL)`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO received_batch_members
      (tenant_id, database_name, batch_id, member_index, sequence, kind, event_id,
       source_payload, observed_at, source_timestamp, original_message_at)
      VALUES ('tenant-a', 'tenant-a-db', 'batch-a', 1, '2', 'message', 'event-a',
       '{}', ${recordedAt}, ${recordedAt}, ${recordedAt})`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO received_batch_members
      (tenant_id, database_name, batch_id, member_index, sequence, kind, event_id,
       source_payload, observed_at, source_timestamp, original_message_at)
      VALUES ('tenant-a', 'tenant-a-db', 'batch-a', 100, '3', 'edit', 'event-c',
       '{}', NULL, NULL, NULL)`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO received_batch_members
      (tenant_id, database_name, batch_id, member_index, sequence, kind, event_id,
       source_payload, observed_at, source_timestamp, original_message_at)
      VALUES ('tenant-a', 'tenant-a-db', 'batch-a', 1, '3', 'message', 'event-c',
       '{}', ${recordedAt}, NULL, NULL)`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO received_stage_attempts
      (claim_id, tenant_id, database_name, batch_id, grant_id, socket_id,
       operation_id, grant_payload, declaration_payload, recorded_at)
      VALUES ('orphan-claim', 'tenant-a', 'tenant-a-db', 'missing-batch',
       'grant-a', 'socket-a', 'operation-a', '{}', '{}', ${recordedAt})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO received_stage_attempts
      (claim_id, tenant_id, database_name, batch_id, grant_id, socket_id,
       operation_id, grant_payload, declaration_payload, recorded_at)
      VALUES ('large-grant', 'tenant-a', 'tenant-a-db', 'batch-a', 'grant-a',
       'socket-a', 'operation-a', ${"g".repeat(65537)}, '{}', ${recordedAt})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO received_batches
      (batch_id, tenant_id, database_name, reservation_id, resource_payload,
       worker_fence, scope_payload, scope_id, window_id, window_after,
       window_through, window_identity_digest, subset_after, subset_through,
       encoder_version, body_sha256, body_bytes, observation_count, lease_id,
       lease_generation, recorded_at)
      VALUES ('bad-parent', 'tenant-a', 'tenant-a-db', 'reservation-missing',
       '{"slot":"a"}', 1, '{}', '1', '2', '0', '2', ${digest}, '1', '2',
       1, ${digest}, 128, 1, 'lease-b', 0, ${recordedAt})`.execute(db),
  ).rejects.toThrow();
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
});

test("tenant 011 migration DDL rolls back and populated down preserves history and schema", async () => {
  const db = await openTenant();
  await seed010(db);
  const historyBefore = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration
    ORDER BY name`.execute(db);
  await sql`CREATE TRIGGER received_batch_members_immutable
    BEFORE UPDATE ON source_refs
    BEGIN SELECT RAISE(ABORT, 'injected migration DDL failure'); END`.execute(
    db,
  );

  await expect(migrate(db, tenantThrough011)).rejects.toThrow();
  expect(
    (
      await sql`SELECT type, name FROM sqlite_master WHERE name LIKE 'received_%'
        OR name = 'ingest_fence_claims_received_parent' ORDER BY type, name`.execute(
        db,
      )
    ).rows,
  ).toEqual([{ type: "trigger", name: "received_batch_members_immutable" }]);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(historyBefore.rows);

  await sql`DROP TRIGGER received_batch_members_immutable`.execute(db);
  await migrate(db, tenantThrough011);
  await insertBatch(db);
  const beforeDown = await schemaSnapshot(db);
  await expect(migrateDown(db, tenantThrough011)).rejects.toThrow(
    "Cannot remove received manifest history",
  );
  expect(await schemaSnapshot(db)).toEqual(beforeDown);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);

  await sql`DELETE FROM received_stage_attempts WHERE claim_id = 'claim-a'`.execute(
    db,
  );
  const membersAndBatch = await schemaSnapshot(db);
  await expect(migrateDown(db, tenantThrough011)).rejects.toThrow(
    "Cannot remove received manifest history",
  );
  expect(await schemaSnapshot(db)).toEqual(membersAndBatch);

  await sql`DELETE FROM received_batch_members WHERE batch_id = 'batch-a'`.execute(
    db,
  );
  const populatedBatch = await schemaSnapshot(db);
  await expect(migrateDown(db, tenantThrough011)).rejects.toThrow(
    "Cannot remove received manifest history",
  );
  expect(await schemaSnapshot(db)).toEqual(populatedBatch);

  await sql`DELETE FROM received_batches WHERE batch_id = 'batch-a'`.execute(
    db,
  );
  await migrateDown(db, tenantThrough011);
  expect(
    (
      await sql`SELECT name FROM sqlite_master WHERE name LIKE 'received_%'
        OR name = 'ingest_fence_claims_received_parent'`.execute(db)
    ).rows,
  ).toEqual([]);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(historyBefore.rows);
  await migrate(db, tenantThrough011);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
});
