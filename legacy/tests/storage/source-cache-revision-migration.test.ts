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
import { controlSourceCacheRevisionMigration } from "../../packages/storage/migrations/control/013-source-cache-revision.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";

const databases: Kysely<ControlSchema>[] = [];
const directories: string[] = [];
const timestamp = "2026-10-02T01:23:45.123Z";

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

const controlThrough012: Record<string, Migration> = {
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
  "012-ingest-reservations": controlIngestReservationsMigration,
};
const controlThrough013: Record<string, Migration> = {
  ...controlThrough012,
  "013-source-cache-revision": controlSourceCacheRevisionMigration,
};

async function migrateUp(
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

async function migrateDown(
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

async function schemaSnapshot(db: r<Kysely<ControlSchema>>) {
  return (
    await sql<{
      type: string;
      name: string;
      tbl_name: string;
      sql: string | null;
    }>`
      SELECT type, name, tbl_name, sql FROM sqlite_master
      WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name
    `.execute(db)
  ).rows;
}

test("physical control 012 to 013 preserves group/cache rows, checks revisions and protects used revisions on down", async () => {
  const db = await openControlDatabase(
    `file:${join(await tempDir("telephone-source-cache-revision-"), "control.db")}`,
  );
  databases.push(db);
  await migrateUp(db, controlThrough012);

  await sql`INSERT INTO tenants (tenant_id, database_name, schema_version, ready, updated_at)
    VALUES ('owner-a', 'owner-a-db', 11, 1, ${timestamp})`.execute(db);
  await sql`INSERT INTO paid_groups
    (id, status, name, owner_tenant_id, access_revision, created_at)
    VALUES ('group-a', 'active', 'Group A', 'owner-a', 4, ${timestamp})`.execute(
    db,
  );
  await sql`INSERT INTO memberships (group_id, tenant_id, active, role)
    VALUES ('group-a', 'owner-a', 1, 'owner')`.execute(db);
  await sql`INSERT INTO chat_assignments (id, group_id, owner_tenant_id, chat_key, active, epoch)
    VALUES ('assignment-a', 'group-a', 'owner-a', 'chat-a', 1, 2)`.execute(db);
  await sql`INSERT INTO group_suggestions
    (id, group_id, assignment_id, target_key, text, assignment_epoch, group_access_revision)
    VALUES ('suggestion-a', 'group-a', 'assignment-a', 'target-a', 'reply', 2, 4)`.execute(
    db,
  );
  await sql`INSERT INTO suggestion_dependencies (suggestion_id, owner_tenant_id, memory_id)
    VALUES ('suggestion-a', 'owner-a', 'memory-a')`.execute(db);
  await sql`INSERT INTO suggestion_slot_generations (group_id, target_key, generation)
    VALUES ('group-a', 'target-a', 7)`.execute(db);
  await sql`INSERT INTO suggestion_publications
    (suggestion_id, slot_generation, source_revision, context_revision, memory_revision,
     model_revision, prompt_revision, reply_language)
    VALUES ('suggestion-a', 7, 'source-r1', 'context-r1', 'memory-r1', 'model-r1', 'prompt-r1', 'en')`.execute(
    db,
  );
  await sql`INSERT INTO source_cache_barriers
    (owner_tenant_id, operation_id, chat_key, operation_payload, state, prepared_at, settled_at)
    VALUES ('owner-a', 'barrier-a', 'chat-a', '{"keep":true}', 'settled', ${timestamp}, ${timestamp})`.execute(
    db,
  );

  const preserved = {
    groups: (
      await sql<{
        id: string;
        status: string;
        name: string;
        owner_tenant_id: string;
        access_revision: number;
        created_at: string;
      }>`SELECT id, status, name, owner_tenant_id, access_revision, created_at FROM paid_groups`.execute(
        db,
      )
    ).rows,
    suggestions: (
      await sql<{
        id: string;
        group_id: string;
        assignment_id: string;
        target_key: string;
        text: string;
        assignment_epoch: number;
        group_access_revision: number;
      }>`SELECT id, group_id, assignment_id, target_key, text, assignment_epoch,
          group_access_revision FROM group_suggestions`.execute(db)
    ).rows,
    dependencies: (await sql`SELECT * FROM suggestion_dependencies`.execute(db))
      .rows,
    generations: (
      await sql`SELECT * FROM suggestion_slot_generations`.execute(db)
    ).rows,
    publications: (await sql`SELECT * FROM suggestion_publications`.execute(db))
      .rows,
    barriers: (await sql`SELECT * FROM source_cache_barriers`.execute(db)).rows,
  };
  const oldHistory = await sql<{
    name: string;
    timestamp: string;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);

  await migrateUp(db, controlThrough013);
  await migrateUp(db, controlThrough013);

  expect(
    (
      await sql`SELECT id, status, name, owner_tenant_id, access_revision, created_at
        FROM paid_groups`.execute(db)
    ).rows,
  ).toEqual(preserved.groups);
  expect(
    (
      await sql`SELECT id, group_id, assignment_id, target_key, text, assignment_epoch,
        group_access_revision FROM group_suggestions`.execute(db)
    ).rows,
  ).toEqual(preserved.suggestions);
  expect(
    (await sql`SELECT source_cache_revision FROM paid_groups`.execute(db)).rows,
  ).toEqual([{ source_cache_revision: 0 }]);
  expect(
    (
      await sql`SELECT group_source_cache_revision FROM group_suggestions`.execute(
        db,
      )
    ).rows,
  ).toEqual([{ group_source_cache_revision: 0 }]);
  expect(
    (await sql`SELECT * FROM suggestion_dependencies`.execute(db)).rows,
  ).toEqual(preserved.dependencies);
  expect(
    (await sql`SELECT * FROM suggestion_slot_generations`.execute(db)).rows,
  ).toEqual(preserved.generations);
  expect(
    (await sql`SELECT * FROM suggestion_publications`.execute(db)).rows,
  ).toEqual(preserved.publications);
  expect(
    (await sql`SELECT * FROM source_cache_barriers`.execute(db)).rows,
  ).toEqual(preserved.barriers);
  const history = await sql<{
    name: string;
    timestamp: string;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(history.rows.slice(0, oldHistory.rows.length)).toEqual(
    oldHistory.rows,
  );
  expect(history.rows.at(-1)?.name).toBe("013-source-cache-revision");
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);

  for (const [table, column] of [
    ["paid_groups", "source_cache_revision"],
    ["group_suggestions", "group_source_cache_revision"],
  ] as const) {
    await expect(
      sql`UPDATE ${sql.table(table)} SET ${sql.ref(column)} = -1`.execute(db),
    ).rejects.toThrow();
    await expect(
      sql`UPDATE ${sql.table(table)} SET ${sql.ref(column)} = 9007199254740992`.execute(
        db,
      ),
    ).rejects.toThrow();
  }

  const schemaBeforeRefusal = await schemaSnapshot(db);
  const historyBeforeRefusal =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );
  for (const used of [
    async () =>
      sql`UPDATE paid_groups SET source_cache_revision = 1 WHERE id = 'group-a'`.execute(
        db,
      ),
    async () =>
      sql`UPDATE group_suggestions SET group_source_cache_revision = 1 WHERE id = 'suggestion-a'`.execute(
        db,
      ),
  ]) {
    await used();
    await expect(migrateDown(db, controlThrough013)).rejects.toThrow(
      "Cannot remove a used source cache revision",
    );
    expect(await schemaSnapshot(db)).toEqual(schemaBeforeRefusal);
    expect(
      (
        await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
          db,
        )
      ).rows,
    ).toEqual(historyBeforeRefusal.rows);
    await sql`UPDATE paid_groups SET source_cache_revision = 0 WHERE id = 'group-a'`.execute(
      db,
    );
    await sql`UPDATE group_suggestions SET group_source_cache_revision = 0 WHERE id = 'suggestion-a'`.execute(
      db,
    );
  }

  await migrateDown(db, controlThrough013);
  for (const [table, column] of [
    ["paid_groups", "source_cache_revision"],
    ["group_suggestions", "group_source_cache_revision"],
  ] as const) {
    const columns = await sql<{
      name: string;
    }>`PRAGMA table_info(${sql.table(table)})`.execute(db);
    expect(
      columns.rows.some((row: r<{ name: string }>) => row.name === column),
    ).toBe(false);
  }
  expect(
    (
      await sql`SELECT id, status, name, owner_tenant_id, access_revision, created_at
        FROM paid_groups`.execute(db)
    ).rows,
  ).toEqual(preserved.groups);
  expect(
    (
      await sql`SELECT id, group_id, assignment_id, target_key, text, assignment_epoch,
        group_access_revision FROM group_suggestions`.execute(db)
    ).rows,
  ).toEqual(preserved.suggestions);
  expect(
    (await sql`SELECT * FROM suggestion_dependencies`.execute(db)).rows,
  ).toEqual(preserved.dependencies);
  expect(
    (await sql`SELECT * FROM suggestion_slot_generations`.execute(db)).rows,
  ).toEqual(preserved.generations);
  expect(
    (await sql`SELECT * FROM suggestion_publications`.execute(db)).rows,
  ).toEqual(preserved.publications);
  expect(
    (await sql`SELECT * FROM source_cache_barriers`.execute(db)).rows,
  ).toEqual(preserved.barriers);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  await migrateUp(db, controlThrough013);
  expect(
    (
      await sql`SELECT source_cache_revision FROM paid_groups WHERE id='group-a'`.execute(
        db,
      )
    ).rows,
  ).toEqual([{ source_cache_revision: 0 }]);
});

test("control 013 rolls back the first ALTER when its second ALTER fails", async () => {
  const db = await openControlDatabase(
    `file:${join(await tempDir("telephone-source-cache-revision-rollback-"), "control.db")}`,
  );
  databases.push(db);
  await migrateUp(db, controlThrough012);

  // Simulate a partially applied schema. The second ALTER must fail, while the
  // migration transaction restores the first ALTER and leaves history intact.
  await sql`ALTER TABLE group_suggestions ADD COLUMN group_source_cache_revision INTEGER NOT NULL DEFAULT 0
    CHECK(group_source_cache_revision BETWEEN 0 AND 9007199254740991)`.execute(
    db,
  );
  const schemaBefore = await schemaSnapshot(db);
  const historyBefore =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );

  await expect(migrateUp(db, controlThrough013)).rejects.toThrow();

  expect(await schemaSnapshot(db)).toEqual(schemaBefore);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(historyBefore.rows);
  const paidGroupColumns = await sql<{
    name: string;
  }>`PRAGMA table_info(paid_groups)`.execute(db);
  expect(
    paidGroupColumns.rows.some(
      (row: r<{ name: string }>) => row.name === "source_cache_revision",
    ),
  ).toBe(false);
});
