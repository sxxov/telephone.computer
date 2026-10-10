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
import { tenantFoundation } from "../../packages/storage/migrations/tenant/001-foundation.js";
import { tenantIdentityMigration } from "../../packages/storage/migrations/tenant/002-tenant-identity.js";
import { tenantReplyabilityMigration } from "../../packages/storage/migrations/tenant/003-replyability.js";
import { tenantSourceIdentityMigration } from "../../packages/storage/migrations/tenant/004-source-identity.js";
import { tenantSourceMessageTimeMigration } from "../../packages/storage/migrations/tenant/005-source-message-time.js";
import { tenantMemoryCalendarMigration } from "../../packages/storage/migrations/tenant/006-memory-calendar.js";
import { tenantProcessingOutcomesMigration } from "../../packages/storage/migrations/tenant/007-processing-outcomes.js";
import { tenantSourceTimePrecisionMigration } from "../../packages/storage/migrations/tenant/008-source-time-precision.js";
import { tenantSourceChangeRejectionsMigration } from "../../packages/storage/migrations/tenant/009-source-change-rejections.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";

const databases: Array<Kysely<TenantSchema> | Kysely<ControlSchema>> = [];
const directories: string[] = [];
const legacyTime = "2026-10-01T12:34:56.123Z";
const exactTime = "2026-10-01T12:34:56.123456789Z";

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

async function migrateUp<Schema>(
  db: wr<Kysely<Schema>>,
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

async function migrateDown<Schema>(
  db: wr<Kysely<Schema>>,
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

const tenantThrough008: Record<string, Migration> = {
  "001-foundation": tenantFoundation,
  "002-tenant-identity": tenantIdentityMigration,
  "003-replyability": tenantReplyabilityMigration,
  "004-source-identity": tenantSourceIdentityMigration,
  "005-source-message-time": tenantSourceMessageTimeMigration,
  "006-memory-calendar": tenantMemoryCalendarMigration,
  "007-processing-outcomes": tenantProcessingOutcomesMigration,
  "008-source-time-precision": tenantSourceTimePrecisionMigration,
};

const tenantThrough009: Record<string, Migration> = {
  ...tenantThrough008,
  "009-source-change-rejections": tenantSourceChangeRejectionsMigration,
};

const controlThrough010: Record<string, Migration> = {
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
};

const controlThrough011: Record<string, Migration> = {
  ...controlThrough010,
  "011-source-cache-rejection": controlSourceCacheRejectionMigration,
};

async function openTenant(): Promise<Kysely<TenantSchema>> {
  const db = await openTenantDatabase(
    `file:${join(await tempDir("telephone-source-rejection-tenant-"), "tenant.db")}`,
  );
  databases.push(db);
  return db;
}

async function openControl(): Promise<Kysely<ControlSchema>> {
  const db = await openControlDatabase(
    `file:${join(await tempDir("telephone-source-rejection-control-"), "control.db")}`,
  );
  databases.push(db);
  return db;
}

async function seedTenantRows(db: r<Kysely<TenantSchema>>): Promise<void> {
  const parentKey = "parent-a";
  await sql`INSERT INTO source_refs
    (id, message_key, connection_id, network, account_id, realm_id,
     conversation_id, message_id, revision_id, observed_at, parent_key,
     part_present, part_id, status)
    VALUES ('source-ref-a', 'message-key-a', 'connection-a', 'whatsapp',
      'account-a', NULL, 'conversation-a', 'message-a', 'revision-a',
      ${legacyTime}, ${parentKey}, 0, NULL, 'present')`.execute(db);
  await sql`INSERT INTO source_parent_heads
    (parent_key, status, generation, revision_id, changed_at,
     original_message_at, original_message_at_exact)
    VALUES (${parentKey}, 'active', 4, 'revision-a', ${legacyTime},
      ${legacyTime}, ${exactTime})`.execute(db);
  await sql`INSERT INTO source_change_intents
    (id, parent_key, kind, operation_payload, result_ref_id, parent_generation,
     invalidated_memories, created_at, processed_at, original_message_at_exact)
    VALUES ('committed-operation-a', ${parentKey}, 'upsert',
      '{"kind":"upsert","generation":4}', 'source-ref-a', 4, 1,
      ${legacyTime}, NULL, ${exactTime})`.execute(db);
}

async function seedControlRows(db: r<Kysely<ControlSchema>>): Promise<void> {
  await sql`INSERT INTO tenants
    (tenant_id, database_name, schema_version, ready, updated_at)
    VALUES ('owner-a', 'owner-a.db', 8, 1, ${legacyTime})`.execute(db);
  await sql`INSERT INTO source_cache_barriers
    (owner_tenant_id, operation_id, chat_key, operation_payload, state,
     prepared_at, settled_at, original_message_at_exact)
    VALUES ('owner-a', 'pending-operation', 'chat-pending', '{"pending":true}',
      'pending', ${legacyTime}, NULL, NULL),
      ('owner-a', 'settled-operation', 'chat-pending', '{"settled":true}',
      'settled', ${legacyTime}, ${legacyTime}, ${exactTime})`.execute(db);
}

test("tenant 009 preserves tenant 008 state, enforces receipt checks, and refuses destructive down", async () => {
  const db = await openTenant();
  await migrateUp(db, tenantThrough008);
  await seedTenantRows(db);
  const beforeRows = await sql`SELECT * FROM source_refs`.execute(db);
  const beforeHeads = await sql`SELECT * FROM source_parent_heads`.execute(db);
  const beforeIntents = await sql`SELECT * FROM source_change_intents`.execute(
    db,
  );
  const beforeRefsSchema = await sql`SELECT sql FROM sqlite_master
    WHERE type = 'table' AND name = 'source_refs'`.execute(db);
  const beforeHeadSchema = await sql`SELECT sql FROM sqlite_master
    WHERE type = 'table' AND name = 'source_parent_heads'`.execute(db);
  const beforeIntentSchema = await sql`SELECT sql FROM sqlite_master
    WHERE type = 'table' AND name = 'source_change_intents'`.execute(db);
  const beforeForeignKeys =
    await sql`PRAGMA foreign_key_list(source_change_intents)`.execute(db);
  const oldHistory = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);

  await migrateUp(db, tenantThrough009);
  expect((await sql`SELECT * FROM source_refs`.execute(db)).rows).toEqual(
    beforeRows.rows,
  );
  expect(
    (await sql`SELECT * FROM source_parent_heads`.execute(db)).rows,
  ).toEqual(beforeHeads.rows);
  expect(
    (await sql`SELECT * FROM source_change_intents`.execute(db)).rows,
  ).toEqual(beforeIntents.rows);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  expect(
    (await sql`PRAGMA foreign_key_list(source_change_intents)`.execute(db))
      .rows,
  ).toEqual(beforeForeignKeys.rows);
  expect(
    (
      await sql`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'source_refs'`.execute(
        db,
      )
    ).rows,
  ).toEqual(beforeRefsSchema.rows);
  expect(
    (
      await sql`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'source_parent_heads'`.execute(
        db,
      )
    ).rows,
  ).toEqual(beforeHeadSchema.rows);
  expect(
    (
      await sql`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'source_change_intents'`.execute(
        db,
      )
    ).rows,
  ).toEqual(beforeIntentSchema.rows);
  expect(
    (
      await sql`SELECT original_message_at_exact FROM source_parent_heads WHERE parent_key = 'parent-a'`.execute(
        db,
      )
    ).rows,
  ).toEqual([{ original_message_at_exact: exactTime }]);
  const afterMigrationHistory = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(afterMigrationHistory.rows.slice(0, oldHistory.rows.length)).toEqual(
    oldHistory.rows,
  );
  expect(afterMigrationHistory.rows).toHaveLength(oldHistory.rows.length + 1);
  await migrateUp(db, tenantThrough009);
  expect(
    (await sql`SELECT * FROM source_change_intents`.execute(db)).rows,
  ).toEqual(beforeIntents.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(afterMigrationHistory.rows);

  await expect(
    sql`UPDATE source_parent_heads SET original_message_at = '2026-10-01T12:34:56.124Z'
      WHERE parent_key = 'parent-a'`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_change_intents
      (id, parent_key, kind, operation_payload, result_ref_id, parent_generation,
       invalidated_memories, created_at, processed_at, original_message_at_exact)
      VALUES ('bad-intent-exact-time', 'parent-a', 'upsert', 'x', NULL, 4, 0,
        ${legacyTime}, NULL, 'not-an-instant')`.execute(db),
  ).rejects.toThrow();

  await migrateDown(db, tenantThrough009);
  expect(
    (await sql`SELECT * FROM source_change_intents`.execute(db)).rows,
  ).toEqual(beforeIntents.rows);
  expect(
    (await sql`SELECT * FROM source_parent_heads`.execute(db)).rows,
  ).toEqual(beforeHeads.rows);
  expect(
    (
      await sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'source_change_rejections'`.execute(
        db,
      )
    ).rows,
  ).toEqual([]);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(oldHistory.rows);
  await migrateUp(db, tenantThrough009);
  expect((await sql`SELECT * FROM source_refs`.execute(db)).rows).toEqual(
    beforeRows.rows,
  );
  expect(
    (await sql`SELECT * FROM source_change_intents`.execute(db)).rows,
  ).toEqual(beforeIntents.rows);
  const readdedHistory = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(readdedHistory.rows.slice(0, oldHistory.rows.length)).toEqual(
    oldHistory.rows,
  );
  expect(
    readdedHistory.rows.map((row: r<{ name: string }>) => row.name),
  ).toEqual(Object.keys(tenantThrough009));

  const rejectSchema = await sql<{ sql: string }>`SELECT sql FROM sqlite_master
    WHERE type = 'table' AND name = 'source_change_rejections'`.execute(db);
  expect(rejectSchema.rows).toHaveLength(1);
  const rejectionColumns = await sql<{
    name: string;
  }>`PRAGMA table_info(source_change_rejections)`.execute(db);
  expect(
    rejectionColumns.rows.map((row: r<{ name: string }>) => row.name),
  ).toEqual([
    "id",
    "operation_payload",
    "original_message_at_exact",
    "reason",
    "created_at",
  ]);
  await sql`INSERT INTO source_change_rejections
    (id, operation_payload, original_message_at_exact, reason, created_at)
    VALUES ('rejected-operation-a', '{"kind":"upsert","generation":4}',
      ${exactTime}, 'head_conflict', ${legacyTime}),
      ('rejected-operation-b', '{"kind":"delete_part","generation":4}',
      NULL, 'source_time_conflict', ${legacyTime}),
      ('rejected-operation-c', '{"kind":"delete_message","generation":4}',
      NULL, 'parent_deleted', ${legacyTime})`.execute(db);
  await expect(
    sql`INSERT INTO source_change_rejections
      (id, operation_payload, original_message_at_exact, reason, created_at)
      VALUES ('bad-reason', 'x', NULL, 'unknown', ${legacyTime})`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_change_rejections
      (id, operation_payload, original_message_at_exact, reason, created_at)
      VALUES ('bad-payload', '', NULL, 'head_conflict', ${legacyTime})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_change_rejections
      (id, operation_payload, original_message_at_exact, reason, created_at)
      VALUES ('', 'x', NULL, 'head_conflict', ${legacyTime})`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_change_rejections
      (id, operation_payload, original_message_at_exact, reason, created_at)
      VALUES (${"r".repeat(257)}, 'x', NULL, 'head_conflict', ${legacyTime})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_change_rejections
      (id, operation_payload, original_message_at_exact, reason, created_at)
      VALUES ('bad-exact-time', 'x', 'not-an-instant', 'head_conflict', ${legacyTime})`.execute(
      db,
    ),
  ).rejects.toThrow();
  const beforeDownRows =
    await sql`SELECT * FROM source_change_rejections`.execute(db);
  const beforeDownHistory = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  await expect(migrateDown(db, tenantThrough009)).rejects.toThrow(
    "Cannot remove captured source change rejections",
  );
  expect(
    (await sql`PRAGMA table_info(source_change_rejections)`.execute(db)).rows,
  ).toEqual(rejectionColumns.rows);
  expect(
    (await sql`SELECT * FROM source_change_rejections`.execute(db)).rows,
  ).toEqual(beforeDownRows.rows);
  expect(
    (await sql`SELECT * FROM source_change_intents`.execute(db)).rows,
  ).toEqual(beforeIntents.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(beforeDownHistory.rows);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  expect(beforeDownHistory.rows.slice(0, oldHistory.rows.length)).toEqual(
    oldHistory.rows,
  );
});

test("control 011 rebuild preserves pending and settled barriers and refuses rejected-history down", async () => {
  const db = await openControl();
  await migrateUp(db, controlThrough010);
  await seedControlRows(db);
  const beforeRows =
    await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
      db,
    );
  const beforeForeignKeys =
    await sql`PRAGMA foreign_key_list(source_cache_barriers)`.execute(db);
  const beforeIndexes = await sql<{
    name: string;
    sql: string | null;
  }>`SELECT name, sql FROM sqlite_master
    WHERE type = 'index' AND tbl_name = 'source_cache_barriers' ORDER BY name`.execute(
    db,
  );
  const beforeHistory = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);

  await migrateUp(db, controlThrough011);
  expect(
    (
      await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
        db,
      )
    ).rows,
  ).toEqual(beforeRows.rows);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  expect(
    (await sql`PRAGMA foreign_key_list(source_cache_barriers)`.execute(db))
      .rows,
  ).toEqual(beforeForeignKeys.rows);
  const indexes = await sql<{
    name: string;
    sql: string | null;
  }>`SELECT name, sql FROM sqlite_master
    WHERE type = 'index' AND tbl_name = 'source_cache_barriers' ORDER BY name`.execute(
    db,
  );
  expect(indexes.rows.map((row: r<{ name: string }>) => row.name)).toEqual(
    beforeIndexes.rows.map((row: r<{ name: string }>) => row.name),
  );
  const pendingIndex = indexes.rows.find(
    (row: r<{ name: string; sql: string | null }>) =>
      row.name === "source_cache_barriers_one_pending_chat",
  );
  expect(pendingIndex?.sql?.replace(/\s+/g, " ")).toBe(
    "CREATE UNIQUE INDEX source_cache_barriers_one_pending_chat ON source_cache_barriers (owner_tenant_id, chat_key) WHERE state = 'pending'",
  );
  const tableSql = await sql<{ sql: string }>`SELECT sql FROM sqlite_master
    WHERE type = 'table' AND name = 'source_cache_barriers'`.execute(db);
  expect(tableSql.rows[0]?.sql).toContain("'rejected'");
  expect(tableSql.rows[0]?.sql).toContain("original_message_at_exact");
  expect(tableSql.rows[0]?.sql).toContain(
    "REFERENCES tenants (tenant_id) ON DELETE CASCADE",
  );
  expect(
    (
      await sql`SELECT original_message_at_exact FROM source_cache_barriers WHERE operation_id = 'settled-operation'`.execute(
        db,
      )
    ).rows,
  ).toEqual([{ original_message_at_exact: exactTime }]);
  const afterMigrationHistory = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(
    afterMigrationHistory.rows.slice(0, beforeHistory.rows.length),
  ).toEqual(beforeHistory.rows);
  expect(afterMigrationHistory.rows).toHaveLength(
    beforeHistory.rows.length + 1,
  );
  await migrateUp(db, controlThrough011);
  expect(
    (
      await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
        db,
      )
    ).rows,
  ).toEqual(beforeRows.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(afterMigrationHistory.rows);

  await expect(
    sql`INSERT INTO source_cache_barriers
      (owner_tenant_id, operation_id, chat_key, operation_payload, state,
       prepared_at, settled_at)
      VALUES ('owner-a', 'pending-with-time', 'chat-new', 'x', 'pending', ${legacyTime}, ${legacyTime})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_cache_barriers
      (owner_tenant_id, operation_id, chat_key, operation_payload, state,
       prepared_at, settled_at)
      VALUES ('owner-a', 'settled-without-time', 'chat-new', 'x', 'settled', ${legacyTime}, NULL)`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_cache_barriers
      (owner_tenant_id, operation_id, chat_key, operation_payload, state,
       prepared_at, settled_at)
      VALUES ('owner-a', 'unknown-state', 'chat-new', 'x', 'other', ${legacyTime}, ${legacyTime})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_cache_barriers
      (owner_tenant_id, operation_id, chat_key, operation_payload, state,
       prepared_at, settled_at)
      VALUES ('owner-a', 'rejected-without-time', 'chat-new', 'x', 'rejected', ${legacyTime}, NULL)`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_cache_barriers
      (owner_tenant_id, operation_id, chat_key, operation_payload, state,
       prepared_at, settled_at)
      VALUES ('owner-a', '', 'chat-new', 'x', 'rejected', ${legacyTime}, ${legacyTime})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_cache_barriers
      (owner_tenant_id, operation_id, chat_key, operation_payload, state,
       prepared_at, settled_at)
      VALUES ('owner-a', 'empty-chat', '', 'x', 'rejected', ${legacyTime}, ${legacyTime})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_cache_barriers
      (owner_tenant_id, operation_id, chat_key, operation_payload, state,
       prepared_at, settled_at)
      VALUES ('owner-a', 'empty-payload', 'chat-new', '', 'rejected', ${legacyTime}, ${legacyTime})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_cache_barriers
      (owner_tenant_id, operation_id, chat_key, operation_payload, state,
       prepared_at, settled_at)
      VALUES ('owner-a', ${"i".repeat(257)}, 'chat-new', 'x', 'rejected', ${legacyTime}, ${legacyTime})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_cache_barriers
      (owner_tenant_id, operation_id, chat_key, operation_payload, state,
       prepared_at, settled_at)
      VALUES ('missing-owner', 'bad-owner', 'chat-new', 'x', 'rejected', ${legacyTime}, ${legacyTime})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_cache_barriers
      (owner_tenant_id, operation_id, chat_key, operation_payload, state,
       prepared_at, settled_at, original_message_at_exact)
      VALUES ('owner-a', 'bad-exact-time', 'chat-new', 'x', 'rejected', ${legacyTime}, ${legacyTime}, 'not-an-instant')`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_cache_barriers
      (owner_tenant_id, operation_id, chat_key, operation_payload, state,
       prepared_at, settled_at)
      VALUES ('owner-a', 'duplicate-pending', 'chat-pending', 'x', 'pending', ${legacyTime}, NULL)`.execute(
      db,
    ),
  ).rejects.toThrow();

  const columnsBeforeDown =
    await sql`PRAGMA table_info(source_cache_barriers)`.execute(db);
  const beforeDownRows =
    await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
      db,
    );
  await sql`UPDATE source_cache_barriers SET state = 'rejected', settled_at = ${legacyTime}
    WHERE operation_id = 'pending-operation'`.execute(db);
  const rejectedRows =
    await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
      db,
    );
  const rejectedHistory = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  await expect(migrateDown(db, controlThrough011)).rejects.toThrow(
    "Cannot remove rejected source cache barriers",
  );
  expect(
    (await sql`PRAGMA table_info(source_cache_barriers)`.execute(db)).rows,
  ).toEqual(columnsBeforeDown.rows);
  expect(
    (
      await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
        db,
      )
    ).rows,
  ).toEqual(rejectedRows.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(rejectedHistory.rows);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);

  await sql`UPDATE source_cache_barriers SET state = 'pending', settled_at = NULL
    WHERE operation_id = 'pending-operation'`.execute(db);
  expect(
    (
      await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
        db,
      )
    ).rows,
  ).toEqual(beforeDownRows.rows);
  await migrateDown(db, controlThrough011);
  expect(
    (
      await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
        db,
      )
    ).rows,
  ).toEqual(beforeRows.rows);
  expect(
    (await sql`PRAGMA foreign_key_list(source_cache_barriers)`.execute(db))
      .rows,
  ).toEqual(beforeForeignKeys.rows);
  const indexesAfterDown = await sql<{
    name: string;
    sql: string | null;
  }>`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'source_cache_barriers' ORDER BY name`.execute(
    db,
  );
  expect(
    indexesAfterDown.rows.map((row: r<{ name: string }>) => row.name),
  ).toEqual(beforeIndexes.rows.map((row: r<{ name: string }>) => row.name));
  const pendingIndexAfterDown = indexesAfterDown.rows.find(
    (row: r<{ name: string; sql: string | null }>) =>
      row.name === "source_cache_barriers_one_pending_chat",
  );
  expect(pendingIndexAfterDown?.sql?.replace(/\s+/g, " ")).toBe(
    "CREATE UNIQUE INDEX source_cache_barriers_one_pending_chat ON source_cache_barriers (owner_tenant_id, chat_key) WHERE state = 'pending'",
  );
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(beforeHistory.rows);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
});

test("control 011 copy failure restores the old physical schema and rows", async () => {
  const db = await openControl();
  await migrateUp(db, controlThrough010);
  await seedControlRows(db);
  const oldTableSql = await sql<{ sql: string }>`SELECT sql FROM sqlite_master
    WHERE type = 'table' AND name = 'source_cache_barriers'`.execute(db);
  const oldIndexes = await sql`SELECT name, sql FROM sqlite_master
    WHERE type = 'index' AND tbl_name = 'source_cache_barriers' ORDER BY name`.execute(
    db,
  );
  const oldForeignKeys =
    await sql`PRAGMA foreign_key_list(source_cache_barriers)`.execute(db);
  const oldRows =
    await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
      db,
    );
  await sql`PRAGMA ignore_check_constraints = ON`.execute(db);
  await sql`UPDATE source_cache_barriers SET state = 'settled', settled_at = NULL
    WHERE operation_id = 'pending-operation'`.execute(db);
  await sql`PRAGMA ignore_check_constraints = OFF`.execute(db);
  const invalidButLegacyRow =
    await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
      db,
    );
  const historyBefore = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);

  await expect(migrateUp(db, controlThrough011)).rejects.toThrow();
  expect(
    (
      await sql`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'source_cache_barriers'`.execute(
        db,
      )
    ).rows,
  ).toEqual(oldTableSql.rows);
  expect(
    (
      await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
        db,
      )
    ).rows,
  ).toEqual(invalidButLegacyRow.rows);
  expect(
    (
      await sql`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'source_cache_barriers' ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(oldIndexes.rows);
  expect(
    (await sql`PRAGMA foreign_key_list(source_cache_barriers)`.execute(db))
      .rows,
  ).toEqual(oldForeignKeys.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(historyBefore.rows);
  expect(
    (
      await sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%source_cache_barriers%' ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual([{ name: "source_cache_barriers" }]);
  await sql`UPDATE source_cache_barriers SET state = 'pending', settled_at = NULL
    WHERE operation_id = 'pending-operation'`.execute(db);
  await migrateUp(db, controlThrough011);
  expect(
    (
      await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
        db,
      )
    ).rows,
  ).toEqual(oldRows.rows);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
});

test("control 011 index DDL failure rolls back after the rebuild rename", async () => {
  const db = await openControl();
  await migrateUp(db, controlThrough010);
  await seedControlRows(db);
  await sql`DROP INDEX source_cache_barriers_one_pending_chat`.execute(db);
  await sql`CREATE TABLE source_cache_barriers_one_pending_chat (sentinel TEXT)`.execute(
    db,
  );
  const oldTableSql = await sql<{ sql: string }>`SELECT sql FROM sqlite_master
    WHERE type = 'table' AND name = 'source_cache_barriers'`.execute(db);
  const oldRows =
    await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
      db,
    );
  const oldForeignKeys =
    await sql`PRAGMA foreign_key_list(source_cache_barriers)`.execute(db);
  const oldIndexes = await sql`SELECT name, sql FROM sqlite_master
    WHERE type = 'index' AND tbl_name = 'source_cache_barriers' ORDER BY name`.execute(
    db,
  );
  const oldHistory = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);

  await expect(migrateUp(db, controlThrough011)).rejects.toThrow();
  expect(
    (
      await sql`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'source_cache_barriers'`.execute(
        db,
      )
    ).rows,
  ).toEqual(oldTableSql.rows);
  expect(
    (
      await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
        db,
      )
    ).rows,
  ).toEqual(oldRows.rows);
  expect(
    (await sql`PRAGMA foreign_key_list(source_cache_barriers)`.execute(db))
      .rows,
  ).toEqual(oldForeignKeys.rows);
  expect(
    (
      await sql`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'source_cache_barriers' ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(oldIndexes.rows);
  expect(
    (
      await sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%source_cache_barriers%' ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual([
    { name: "source_cache_barriers" },
    { name: "source_cache_barriers_one_pending_chat" },
  ]);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(oldHistory.rows);

  await sql`DROP TABLE source_cache_barriers_one_pending_chat`.execute(db);
  await sql`CREATE UNIQUE INDEX source_cache_barriers_one_pending_chat
    ON source_cache_barriers (owner_tenant_id, chat_key)
    WHERE state = 'pending'`.execute(db);
  await migrateUp(db, controlThrough011);
  expect(
    (
      await sql`SELECT * FROM source_cache_barriers ORDER BY operation_id`.execute(
        db,
      )
    ).rows,
  ).toEqual(oldRows.rows);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
});
