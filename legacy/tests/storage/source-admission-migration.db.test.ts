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
  SOURCE_ADMISSION_TABLES,
  tenantSourceRevisionClaimsMigration,
} from "../../packages/storage/migrations/tenant/012-source-revision-claims.js";
import {
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";

const databases: Kysely<TenantSchema>[] = [];
const directories: string[] = [];
const at = "2026-10-02T00:00:00.000Z";
const exactAt = "2026-10-02T00:00:00.123456789Z";
const digest = "a".repeat(64);
const claimId = "b".repeat(64);
const proposalId = "c".repeat(64);
const sourceRefId = "d".repeat(64);

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  databases.length = 0;
  directories.length = 0;
});

async function tempDir(prefix: r<string>): Promise<string> {
  const directory = await makeTempDir(prefix);
  directories.push(directory);
  return directory;
}

const tenantThrough011: Record<string, Migration> = {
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
  "011-received-manifests": tenantReceivedManifestsMigration,
};
const tenantThrough012: Record<string, Migration> = {
  ...tenantThrough011,
  "012-source-revision-claims": tenantSourceRevisionClaimsMigration,
};

async function migrateUp(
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
  const db = await openTenantDatabase(
    `file:${join(await tempDir("telephone-source-admission-migration-"), "tenant.db")}`,
  );
  databases.push(db);
  return db;
}

async function seedTenant011(db: wr<Kysely<TenantSchema>>): Promise<void> {
  await migrateUp(db, tenantThrough011);
  await sql`INSERT INTO tenant_identity (tenant_id, database_name, created_at)
    VALUES ('tenant-a', 'tenant-a-db', ${at})`.execute(db);
  await sql`INSERT INTO ingest_fence_claims
    (reservation_id, tenant_id, database_name, resource_payload, generation, recorded_at)
    VALUES ('reservation-a', 'tenant-a', 'tenant-a-db', '{"slot":"a"}', 1, ${at})`.execute(
    db,
  );
  await sql`INSERT INTO received_batches
    (batch_id, tenant_id, database_name, reservation_id, resource_payload,
     worker_fence, scope_payload, scope_id, window_id, window_after,
     window_through, window_identity_digest, subset_after, subset_through,
     encoder_version, body_sha256, body_bytes, observation_count, lease_id,
     lease_generation, recorded_at)
    VALUES ('batch-a', 'tenant-a', 'tenant-a-db', 'reservation-a', '{"slot":"a"}',
      1, '{"scope":"a"}', '1', '2', '0', '2', ${digest}, '1', '2',
      1, ${digest}, 128, 1, 'lease-a', 0, ${at})`.execute(db);
  await sql`INSERT INTO received_batch_members
    (tenant_id, database_name, batch_id, member_index, sequence, kind, event_id,
     source_payload, observed_at, source_timestamp, original_message_at)
    VALUES ('tenant-a', 'tenant-a-db', 'batch-a', 0, '1', 'message', 'event-a',
      '{"network":"whatsapp","messageId":"message-a"}', ${at}, ${at}, ${at})`.execute(
    db,
  );
  await sql`INSERT INTO received_stage_attempts
    (claim_id, tenant_id, database_name, batch_id, grant_id, socket_id,
     operation_id, grant_payload, declaration_payload, recorded_at)
    VALUES ('stage-claim-a', 'tenant-a', 'tenant-a-db', 'batch-a', 'grant-a',
      'socket-a', 'stage-operation-a', '{"grant":"a"}', '{"declaration":"a"}', ${at})`.execute(
    db,
  );
  await sql`INSERT INTO source_change_rejections
    (id, operation_payload, original_message_at_exact, reason, created_at)
    VALUES ('old-rejection', '{"preserve":true}', NULL, 'head_conflict', ${at})`.execute(
    db,
  );
}

async function insertProposal(
  db: wr<Kysely<TenantSchema>>,
  operationId = proposalId,
  batchId = "batch-a",
): Promise<void> {
  await sql`INSERT INTO source_admission_proposals
    (operation_id, tenant_id, database_name, batch_id, member_index,
     reservation_id, resource_payload, worker_fence, owner_connection_id,
     claim_id, key_payload, semantic_digest, operation_payload,
     original_message_at_exact, expected_parent_generation, source_ref_id, observed_at)
    VALUES (${operationId}, 'tenant-a', 'tenant-a-db', ${batchId}, 0,
      'reservation-a', '{"slot":"a"}', 1, 'owner-connection-a', ${claimId},
      '[1,"key"]', ${digest}, '{"operation":"frozen"}', ${exactAt}, 0,
      ${sourceRefId}, ${at})`.execute(db);
}

async function schemaSnapshot(db: r<Kysely<TenantSchema>>) {
  const result = await sql<{
    type: string;
    name: string;
    tbl_name: string;
    sql: string | null;
  }>`
      SELECT type, name, tbl_name, sql FROM sqlite_master
      WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name
    `.execute(db);
  return result.rows;
}

test("physical tenant 011 to 012 preserves received/source history and installs constrained admission relations", async () => {
  const db = await openTenant();
  await seedTenant011(db);
  const oldReceived = {
    batches: (await sql`SELECT * FROM received_batches`.execute(db)).rows,
    members: (await sql`SELECT * FROM received_batch_members`.execute(db)).rows,
    attempts: (await sql`SELECT * FROM received_stage_attempts`.execute(db))
      .rows,
    rejections: (await sql`SELECT * FROM source_change_rejections`.execute(db))
      .rows,
    fences: (await sql`SELECT * FROM ingest_fence_claims`.execute(db)).rows,
  };
  const oldHistory = await sql<{
    name: string;
    timestamp: string;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);

  await migrateUp(db, tenantThrough012);
  await migrateUp(db, tenantThrough012);

  for (const table of Object.keys(SOURCE_ADMISSION_TABLES)) {
    expect(
      (await sql`SELECT * FROM ${sql.table(table)}`.execute(db)).rows,
    ).toEqual([]);
  }
  expect((await sql`SELECT * FROM received_batches`.execute(db)).rows).toEqual(
    oldReceived.batches,
  );
  expect(
    (await sql`SELECT * FROM received_batch_members`.execute(db)).rows,
  ).toEqual(oldReceived.members);
  expect(
    (await sql`SELECT * FROM received_stage_attempts`.execute(db)).rows,
  ).toEqual(oldReceived.attempts);
  expect(
    (await sql`SELECT * FROM source_change_rejections`.execute(db)).rows,
  ).toEqual(oldReceived.rejections);
  expect(
    (await sql`SELECT * FROM ingest_fence_claims`.execute(db)).rows,
  ).toEqual(oldReceived.fences);
  const history = await sql<{
    name: string;
    timestamp: string;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(history.rows.slice(0, oldHistory.rows.length)).toEqual(
    oldHistory.rows,
  );
  expect(history.rows.at(-1)?.name).toBe("012-source-revision-claims");

  const tables = Object.keys(SOURCE_ADMISSION_TABLES) as Array<
    keyof typeof SOURCE_ADMISSION_TABLES
  >;
  for (const table of tables) {
    const foreignKeys = await sql<{
      table: string;
    }>`PRAGMA foreign_key_list(${sql.table(table)})`.execute(db);
    expect(foreignKeys.rows.length).toBeGreaterThan(0);
    const triggers = await sql`SELECT name FROM sqlite_master
      WHERE type='trigger' AND name=${`${table}_immutable`}`.execute(db);
    expect(triggers.rows).toHaveLength(1);
  }
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);

  await expect(
    insertProposal(db, "e".repeat(64), "missing-batch"),
  ).rejects.toThrow();
  await insertProposal(db);
  await expect(insertProposal(db, "e".repeat(64))).rejects.toThrow();
  await sql`INSERT INTO source_refs
    (id, message_key, connection_id, network, account_id, realm_id, conversation_id,
     message_id, revision_id, observed_at, parent_key, part_present, part_id, status)
    VALUES (${sourceRefId}, 'message-key-a', 'owner-connection-a', 'whatsapp',
      'account-a', NULL, 'chat-a', 'message-a', NULL, ${at}, 'parent-a', 0, NULL, 'present')`.execute(
    db,
  );
  await sql`INSERT INTO source_change_intents
    (id, parent_key, kind, operation_payload, result_ref_id, parent_generation,
     invalidated_memories, created_at, processed_at, original_message_at_exact)
    VALUES (${proposalId}, 'parent-a', 'upsert', '{"operation":"frozen"}',
      ${sourceRefId}, 1, 0, ${at}, NULL, ${exactAt})`.execute(db);
  await sql`INSERT INTO source_revision_claims
    (claim_id, tenant_id, database_name, key_payload, semantic_digest,
     winning_operation_id, source_ref_id, parent_generation)
    VALUES (${claimId}, 'tenant-a', 'tenant-a-db', '[1,"key"]', ${digest},
      ${proposalId}, ${sourceRefId}, 1)`.execute(db);
  await expect(
    sql`INSERT INTO source_revision_claims
      (claim_id, tenant_id, database_name, key_payload, semantic_digest,
       winning_operation_id, source_ref_id, parent_generation)
      VALUES (${"e".repeat(64)}, 'tenant-a', 'tenant-a-db', '[1,"key"]', ${digest},
        ${proposalId}, ${sourceRefId}, 1)`.execute(db),
  ).rejects.toThrow();
  await sql`INSERT INTO source_admission_observations
    (tenant_id, database_name, batch_id, member_index, operation_id, claim_id,
     winning_operation_id, replay_operation_id)
    VALUES ('tenant-a', 'tenant-a-db', 'batch-a', 0, ${proposalId}, ${claimId},
      ${proposalId}, NULL)`.execute(db);
  await expect(
    sql`INSERT INTO source_admission_observations
      (tenant_id, database_name, batch_id, member_index, operation_id, claim_id,
       winning_operation_id, replay_operation_id)
      VALUES ('tenant-a', 'tenant-a-db', 'batch-a', 0, ${"f".repeat(64)}, ${claimId},
        ${proposalId}, ${proposalId})`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`UPDATE source_admission_proposals SET observed_at='changed' WHERE operation_id=${proposalId}`.execute(
      db,
    ),
  ).rejects.toThrow("Source admission history is immutable");

  const schemaBeforeDown = await schemaSnapshot(db);
  const historyBeforeDown =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );
  const proposalsBeforeDown =
    await sql`SELECT * FROM source_admission_proposals`.execute(db);
  await expect(migrateDown(db, tenantThrough012)).rejects.toThrow(
    "Cannot remove source admission history",
  );
  expect(await schemaSnapshot(db)).toEqual(schemaBeforeDown);
  expect(
    (await sql`SELECT * FROM source_admission_proposals`.execute(db)).rows,
  ).toEqual(proposalsBeforeDown.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(historyBeforeDown.rows);
});

test("tenant 012 creation failure rolls back all earlier relations, triggers and migration history", async () => {
  const db = await openTenant();
  await seedTenant011(db);
  await sql`CREATE TABLE source_admission_observations (sentinel TEXT)`.execute(
    db,
  );
  const schemaBefore = await schemaSnapshot(db);
  const historyBefore =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );

  await expect(migrateUp(db, tenantThrough012)).rejects.toThrow();

  expect(await schemaSnapshot(db)).toEqual(schemaBefore);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(historyBefore.rows);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
});
