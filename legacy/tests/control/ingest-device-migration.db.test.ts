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
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import { migrateControl } from "../../packages/storage/src/migrate.js";

const databases: Kysely<ControlSchema>[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  databases.length = 0;
  directories.length = 0;
});

async function migrateThrough007(db: wr<Kysely<ControlSchema>>): Promise<void> {
  const migrations: Record<string, Migration> = {
    "001-foundation": controlFoundationMigration,
    "002-group-domain": controlGroupDomainMigration,
    "003-better-auth": controlBetterAuthMigration,
    "004-tenant-provisioning": controlTenantProvisioningMigration,
    "005-provisioning-claim": controlProvisioningClaimMigration,
    "006-suggestion-publication": controlSuggestionPublicationMigration,
    "007-source-cache-barrier": controlSourceCacheBarrierMigration,
  };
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

test("migration 008 adds ingest devices without changing existing control rows and enforces ownership constraints", async () => {
  const directory = await makeTempDir("telephone-device-migration-");
  directories.push(directory);
  const db = await openControlDatabase(`file:${join(directory, "control.db")}`);
  databases.push(db);
  await migrateThrough007(db);

  // SQL user rows are sufficient for this migration-only schema test; auth route
  // behavior and session validation are covered by the real-auth service suite.
  const now = "2026-10-01T00:00:00.000Z";
  await sql`INSERT INTO "user"
    (id, name, email, "emailVerified", image, "createdAt", "updatedAt")
    VALUES ('user-a', 'Synthetic A', 'a@example.test', 1, NULL, ${now}, ${now}),
           ('user-b', 'Synthetic B', 'b@example.test', 1, NULL, ${now}, ${now})`.execute(
    db,
  );
  await sql`INSERT INTO "session"
    (id, expiresAt, token, createdAt, updatedAt, userId)
    VALUES ('session-a', ${now}, 'synthetic-token-a', ${now}, ${now}, 'user-a')`.execute(
    db,
  );
  await db
    .insertInto("paid_groups")
    .values({
      id: "group-existing",
      status: "provisioning",
      name: "Existing group",
      owner_tenant_id: "owner-existing",
      created_at: now,
    })
    .execute();

  const usersBefore = await sql<{
    id: string;
    email: string;
    emailVerified: number;
  }>`SELECT id, email, "emailVerified" FROM "user" ORDER BY id`.execute(db);
  const sessionsBefore = await sql<{
    id: string;
    userId: string;
    token: string;
  }>`SELECT id, userId, token FROM "session" ORDER BY id`.execute(db);
  const groupsBefore = await db
    .selectFrom("paid_groups")
    .select([
      "id",
      "status",
      "name",
      "owner_tenant_id",
      "access_revision",
      "created_at",
    ])
    .orderBy("id")
    .execute();
  const historyBefore = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(
    historyBefore.rows.map((row: r<{ name: string }>) => row.name),
  ).toEqual([
    "001-foundation",
    "002-group-domain",
    "003-better-auth",
    "004-tenant-provisioning",
    "005-provisioning-claim",
    "006-suggestion-publication",
    "007-source-cache-barrier",
  ]);

  await migrateControl(db);

  expect(
    (
      await sql`SELECT id, email, "emailVerified" FROM "user" ORDER BY id`.execute(
        db,
      )
    ).rows,
  ).toEqual(usersBefore.rows);
  expect(
    (await sql`SELECT id, userId, token FROM "session" ORDER BY id`.execute(db))
      .rows,
  ).toEqual(sessionsBefore.rows);
  expect(
    await db
      .selectFrom("paid_groups")
      .select([
        "id",
        "status",
        "name",
        "owner_tenant_id",
        "access_revision",
        "created_at",
      ])
      .orderBy("id")
      .execute(),
  ).toEqual(groupsBefore);
  expect(
    await db
      .selectFrom("paid_groups")
      .select("source_cache_revision")
      .execute(),
  ).toEqual([{ source_cache_revision: 0 }]);
  const historyAfter = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(historyAfter.rows.slice(0, historyBefore.rows.length)).toEqual(
    historyBefore.rows,
  );
  expect(historyAfter.rows.map((row: r<{ name: string }>) => row.name)).toEqual(
    [
      ...historyBefore.rows.map((row: r<{ name: string }>) => row.name),
      "008-ingest-devices",
      "009-source-time-precision",
      "010-source-links",
      "011-source-cache-rejection",
      "012-ingest-reservations",
      "013-source-cache-revision",
      "014-context-read-grants",
      "015-observed-work-saga",
      "016-ingest-reservation-history",
      "017-planned-local-slot-upgrades",
      "018-admitted-upload-continuations",
    ],
  );
  expect(await db.selectFrom("ingest_devices").selectAll().execute()).toEqual(
    [],
  );
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);

  await db
    .insertInto("ingest_devices")
    .values({
      id: "registration-a",
      user_id: "user-a",
      installation_id: "installation-shared",
      created_at: now,
      revoked_at: null,
    })
    .execute();
  await expect(
    db
      .insertInto("ingest_devices")
      .values({
        id: "registration-a-duplicate-natural-key",
        user_id: "user-a",
        installation_id: "installation-shared",
        created_at: now,
        revoked_at: null,
      })
      .execute(),
  ).rejects.toThrow();
  await db
    .insertInto("ingest_devices")
    .values({
      id: "registration-b",
      user_id: "user-b",
      installation_id: "installation-shared",
      created_at: now,
      revoked_at: null,
    })
    .execute();
  await expect(
    db
      .insertInto("ingest_devices")
      .values({
        id: "registration-orphan",
        user_id: "missing-user",
        installation_id: "installation-orphan",
        created_at: now,
        revoked_at: null,
      })
      .execute(),
  ).rejects.toThrow();

  await sql`DELETE FROM "user" WHERE id = 'user-a'`.execute(db);
  expect(
    await db.selectFrom("ingest_devices").selectAll().orderBy("id").execute(),
  ).toEqual([
    {
      id: "registration-b",
      user_id: "user-b",
      installation_id: "installation-shared",
      created_at: now,
      revoked_at: null,
    },
  ]);
  expect(await db.selectFrom("session").select("id").execute()).toEqual([]);
  expect(
    await db
      .selectFrom("paid_groups")
      .select([
        "id",
        "status",
        "name",
        "owner_tenant_id",
        "access_revision",
        "created_at",
      ])
      .execute(),
  ).toEqual(groupsBefore);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
});
