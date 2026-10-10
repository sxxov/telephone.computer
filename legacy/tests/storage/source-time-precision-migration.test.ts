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
import { tenantFoundation } from "../../packages/storage/migrations/tenant/001-foundation.js";
import { tenantIdentityMigration } from "../../packages/storage/migrations/tenant/002-tenant-identity.js";
import { tenantReplyabilityMigration } from "../../packages/storage/migrations/tenant/003-replyability.js";
import { tenantSourceIdentityMigration } from "../../packages/storage/migrations/tenant/004-source-identity.js";
import { tenantSourceMessageTimeMigration } from "../../packages/storage/migrations/tenant/005-source-message-time.js";
import { tenantMemoryCalendarMigration } from "../../packages/storage/migrations/tenant/006-memory-calendar.js";
import { tenantProcessingOutcomesMigration } from "../../packages/storage/migrations/tenant/007-processing-outcomes.js";
import { controlSourceTimePrecisionMigration } from "../../packages/storage/migrations/control/009-source-time-precision.js";
import { tenantSourceTimePrecisionMigration } from "../../packages/storage/migrations/tenant/008-source-time-precision.js";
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

async function migrateTenant(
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

async function migrateTenantDown(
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

async function migrateControl(
  db: wr<Kysely<ControlSchema>>,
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

async function migrateControlDown(
  db: wr<Kysely<ControlSchema>>,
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

const tenantBeforePrecision: Record<string, Migration> = {
  "001-foundation": tenantFoundation,
  "002-tenant-identity": tenantIdentityMigration,
  "003-replyability": tenantReplyabilityMigration,
  "004-source-identity": tenantSourceIdentityMigration,
  "005-source-message-time": tenantSourceMessageTimeMigration,
  "006-memory-calendar": tenantMemoryCalendarMigration,
  "007-processing-outcomes": tenantProcessingOutcomesMigration,
};

const tenantWithPrecision: Record<string, Migration> = {
  ...tenantBeforePrecision,
  "008-source-time-precision": tenantSourceTimePrecisionMigration,
};

const controlBeforePrecision: Record<string, Migration> = {
  "001-foundation": controlFoundationMigration,
  "002-group-domain": controlGroupDomainMigration,
  "003-better-auth": controlBetterAuthMigration,
  "004-tenant-provisioning": controlTenantProvisioningMigration,
  "005-provisioning-claim": controlProvisioningClaimMigration,
  "006-suggestion-publication": controlSuggestionPublicationMigration,
  "007-source-cache-barrier": controlSourceCacheBarrierMigration,
  "008-ingest-devices": controlIngestDevicesMigration,
};

const controlWithPrecision: Record<string, Migration> = {
  ...controlBeforePrecision,
  "009-source-time-precision": controlSourceTimePrecisionMigration,
};

async function openTenant(): Promise<Kysely<TenantSchema>> {
  const db = await openTenantDatabase(
    `file:${join(await tempDir("telephone-time-precision-tenant-"), "tenant.db")}`,
  );
  databases.push(db);
  return db;
}

async function openControl(): Promise<Kysely<ControlSchema>> {
  const db = await openControlDatabase(
    `file:${join(await tempDir("telephone-time-precision-control-"), "control.db")}`,
  );
  databases.push(db);
  return db;
}

async function seedLegacyTenant(db: r<Kysely<TenantSchema>>): Promise<void> {
  await sql`INSERT INTO source_parent_heads
    (parent_key, status, generation, revision_id, changed_at, original_message_at)
    VALUES ('parent-a', 'active', 4, 'revision-a', ${legacyTime}, ${legacyTime})`.execute(
    db,
  );
  await sql`INSERT INTO source_change_intents
    (id, parent_key, kind, operation_payload, result_ref_id, parent_generation,
     invalidated_memories, created_at, processed_at)
    VALUES ('intent-a', 'parent-a', 'upsert', '{"legacy":"payload"}', NULL,
      4, 2, ${legacyTime}, NULL)`.execute(db);
}

async function seedLegacyControl(db: r<Kysely<ControlSchema>>): Promise<void> {
  await sql`INSERT INTO tenants
    (tenant_id, database_name, schema_version, ready, updated_at)
    VALUES ('owner-a', 'owner-a.db', 7, 1, ${legacyTime})`.execute(db);
  await sql`INSERT INTO source_cache_barriers
    (owner_tenant_id, operation_id, chat_key, operation_payload, state,
     prepared_at, settled_at)
    VALUES ('owner-a', 'operation-a', 'chat-a', '{"legacy":"payload"}',
      'settled', ${legacyTime}, ${legacyTime})`.execute(db);
}

test("tenant precision migration preserves populated legacy rows, leaves precision unknown, and repeats safely", async () => {
  const db = await openTenant();
  await migrateTenant(db, tenantBeforePrecision);
  await seedLegacyTenant(db);
  const oldHistory =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );

  await migrateTenant(db, tenantWithPrecision);
  const first =
    await sql`SELECT * FROM source_parent_heads WHERE parent_key = 'parent-a'`.execute(
      db,
    );
  const intent =
    await sql`SELECT * FROM source_change_intents WHERE id = 'intent-a'`.execute(
      db,
    );
  expect(first.rows[0]).toMatchObject({
    original_message_at: legacyTime,
    original_message_at_exact: null,
    generation: 4,
    revision_id: "revision-a",
  });
  expect(intent.rows[0]).toMatchObject({
    operation_payload: '{"legacy":"payload"}',
    original_message_at_exact: null,
    parent_generation: 4,
    invalidated_memories: 2,
  });
  const expandedHistory =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );
  expect(expandedHistory.rows.slice(0, oldHistory.rows.length)).toEqual(
    oldHistory.rows,
  );
  expect(expandedHistory.rows).toHaveLength(oldHistory.rows.length + 1);

  await migrateTenant(db, tenantWithPrecision);
  expect(
    (
      await sql`SELECT * FROM source_parent_heads WHERE parent_key = 'parent-a'`.execute(
        db,
      )
    ).rows,
  ).toEqual(first.rows);
  expect(
    (
      await sql`SELECT * FROM source_change_intents WHERE id = 'intent-a'`.execute(
        db,
      )
    ).rows,
  ).toEqual(intent.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(expandedHistory.rows);

  await sql`UPDATE source_parent_heads SET original_message_at_exact = ${exactTime}
    WHERE parent_key = 'parent-a'`.execute(db);
  await sql`UPDATE source_parent_heads SET original_message_at_exact = NULL
    WHERE parent_key = 'parent-a'`.execute(db);

  await expect(
    sql`UPDATE source_parent_heads SET original_message_at = NULL,
      original_message_at_exact = ${exactTime} WHERE parent_key = 'parent-a'`.execute(
      db,
    ),
  ).rejects.toThrow();
  await sql`INSERT INTO source_change_intents
    (id, parent_key, kind, operation_payload, result_ref_id, parent_generation,
     invalidated_memories, created_at, processed_at, original_message_at_exact)
    VALUES ('valid-exact', 'parent-a', 'upsert', 'x', NULL, 4, 0, ${legacyTime}, NULL, ${exactTime})`.execute(
    db,
  );
  await sql`DELETE FROM source_change_intents WHERE id = 'valid-exact'`.execute(
    db,
  );
  await expect(
    sql`UPDATE source_parent_heads SET original_message_at = '2026-10-01T12:34:56.124Z',
      original_message_at_exact = ${exactTime} WHERE parent_key = 'parent-a'`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO source_change_intents
    (id, parent_key, kind, operation_payload, result_ref_id, parent_generation,
     invalidated_memories, created_at, processed_at, original_message_at_exact)
    VALUES ('bad-shape', 'parent-a', 'upsert', 'x', NULL, 4, 0, ${legacyTime}, NULL, 'not-an-instant')`.execute(
      db,
    ),
  ).rejects.toThrow();
});

test("tenant down permits only NULL precision and preserves legacy rows and migration history", async () => {
  const db = await openTenant();
  await migrateTenant(db, tenantBeforePrecision);
  await seedLegacyTenant(db);
  await migrateTenant(db, tenantWithPrecision);
  const historyBefore =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );
  await migrateTenantDown(db, tenantWithPrecision);

  const head =
    await sql`SELECT parent_key, original_message_at FROM source_parent_heads WHERE parent_key = 'parent-a'`.execute(
      db,
    );
  const intent =
    await sql`SELECT id, operation_payload, parent_generation FROM source_change_intents WHERE id = 'intent-a'`.execute(
      db,
    );
  expect(head.rows).toEqual([
    { parent_key: "parent-a", original_message_at: legacyTime },
  ]);
  expect(intent.rows).toEqual([
    {
      id: "intent-a",
      operation_payload: '{"legacy":"payload"}',
      parent_generation: 4,
    },
  ]);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(historyBefore.rows.slice(0, -1));

  await migrateTenant(db, tenantWithPrecision);
  await sql`UPDATE source_change_intents SET original_message_at_exact = ${exactTime} WHERE id = 'intent-a'`.execute(
    db,
  );
  const columnsBefore =
    await sql`PRAGMA table_info(source_parent_heads)`.execute(db);
  const intentColumnsBefore =
    await sql`PRAGMA table_info(source_change_intents)`.execute(db);
  const preservedHead = await sql`SELECT * FROM source_parent_heads`.execute(
    db,
  );
  const preservedIntents =
    await sql`SELECT * FROM source_change_intents`.execute(db);
  const preservedHistory =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );
  await expect(migrateTenantDown(db, tenantWithPrecision)).rejects.toThrow();
  expect(
    (await sql`PRAGMA table_info(source_parent_heads)`.execute(db)).rows,
  ).toEqual(columnsBefore.rows);
  expect(
    (await sql`PRAGMA table_info(source_change_intents)`.execute(db)).rows,
  ).toEqual(intentColumnsBefore.rows);
  expect(
    (await sql`SELECT * FROM source_parent_heads`.execute(db)).rows,
  ).toEqual(preservedHead.rows);
  expect(
    (await sql`SELECT * FROM source_change_intents`.execute(db)).rows,
  ).toEqual(preservedIntents.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(preservedHistory.rows);
});

test("control precision migration preserves populated legacy barriers and refuses destructive down", async () => {
  const db = await openControl();
  await migrateControl(db, controlBeforePrecision);
  await seedLegacyControl(db);
  const oldHistory =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );

  await migrateControl(db, controlWithPrecision);
  const barriers =
    await sql`SELECT * FROM source_cache_barriers WHERE operation_id = 'operation-a'`.execute(
      db,
    );
  expect(barriers.rows[0]).toMatchObject({
    operation_payload: '{"legacy":"payload"}',
    original_message_at_exact: null,
    state: "settled",
    prepared_at: legacyTime,
    settled_at: legacyTime,
  });
  const expandedHistory =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );
  expect(expandedHistory.rows.slice(0, oldHistory.rows.length)).toEqual(
    oldHistory.rows,
  );
  expect(expandedHistory.rows).toHaveLength(oldHistory.rows.length + 1);
  await migrateControl(db, controlWithPrecision);
  expect(
    (
      await sql`SELECT * FROM source_cache_barriers WHERE operation_id = 'operation-a'`.execute(
        db,
      )
    ).rows,
  ).toEqual(barriers.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(expandedHistory.rows);

  await sql`UPDATE source_cache_barriers SET original_message_at_exact = ${exactTime}
    WHERE operation_id = 'operation-a'`.execute(db);
  await expect(
    sql`INSERT INTO source_cache_barriers
      (owner_tenant_id, operation_id, chat_key, operation_payload, state,
       prepared_at, settled_at, original_message_at_exact)
      VALUES ('owner-a', 'bad-shape', 'chat-a', 'x', 'settled', ${legacyTime}, ${legacyTime}, 'not-an-instant')`.execute(
      db,
    ),
  ).rejects.toThrow();
  await sql`UPDATE source_cache_barriers SET original_message_at_exact = NULL
    WHERE operation_id = 'operation-a'`.execute(db);

  const columnsBefore =
    await sql`PRAGMA table_info(source_cache_barriers)`.execute(db);
  const historyBefore =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );
  await migrateControlDown(db, controlWithPrecision);
  expect(
    (await sql`PRAGMA table_info(source_cache_barriers)`.execute(db)).rows,
  ).toEqual(columnsBefore.rows.slice(0, -1));
  expect(
    (
      await sql`SELECT * FROM source_cache_barriers WHERE operation_id = 'operation-a'`.execute(
        db,
      )
    ).rows[0],
  ).toMatchObject({ operation_payload: '{"legacy":"payload"}' });
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(historyBefore.rows.slice(0, -1));

  await migrateControl(db, controlWithPrecision);
  await sql`UPDATE source_cache_barriers SET original_message_at_exact = ${exactTime} WHERE operation_id = 'operation-a'`.execute(
    db,
  );
  const protectedColumns =
    await sql`PRAGMA table_info(source_cache_barriers)`.execute(db);
  const protectedRows = await sql`SELECT * FROM source_cache_barriers`.execute(
    db,
  );
  const protectedHistory =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );
  await expect(migrateControlDown(db, controlWithPrecision)).rejects.toThrow();
  expect(
    (await sql`PRAGMA table_info(source_cache_barriers)`.execute(db)).rows,
  ).toEqual(protectedColumns.rows);
  expect(
    (await sql`SELECT * FROM source_cache_barriers`.execute(db)).rows,
  ).toEqual(protectedRows.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(protectedHistory.rows);
});
