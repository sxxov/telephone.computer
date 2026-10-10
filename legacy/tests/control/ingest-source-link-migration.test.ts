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
import { controlContextReadGrantsMigration } from "../../packages/storage/migrations/control/014-context-read-grants.js";
import { controlObservedWorkMigration } from "../../packages/storage/migrations/control/015-observed-work-saga.js";
import { controlIngestReservationHistoryMigration } from "../../packages/storage/migrations/control/016-ingest-reservation-history.js";
import { controlPlannedLocalSlotUpgradesMigration } from "../../packages/storage/migrations/control/017-planned-local-slot-upgrades.js";
import { controlAdmittedUploadContinuationsMigration } from "../../packages/storage/migrations/control/018-admitted-upload-continuations.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import { migrateControl } from "../../packages/storage/src/migrate.js";

const databases: Kysely<ControlSchema>[] = [];
const directories: string[] = [];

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

const controlThrough009: Record<string, Migration> = {
  "001-foundation": controlFoundationMigration,
  "002-group-domain": controlGroupDomainMigration,
  "003-better-auth": controlBetterAuthMigration,
  "004-tenant-provisioning": controlTenantProvisioningMigration,
  "005-provisioning-claim": controlProvisioningClaimMigration,
  "006-suggestion-publication": controlSuggestionPublicationMigration,
  "007-source-cache-barrier": controlSourceCacheBarrierMigration,
  "008-ingest-devices": controlIngestDevicesMigration,
  "009-source-time-precision": controlSourceTimePrecisionMigration,
};

const controlThrough010: Record<string, Migration> = {
  ...controlThrough009,
  "010-source-links": controlSourceLinksMigration,
};

const controlThrough011: Record<string, Migration> = {
  ...controlThrough010,
  "011-source-cache-rejection": controlSourceCacheRejectionMigration,
  "012-ingest-reservations": controlIngestReservationsMigration,
};

const controlThrough013: Record<string, Migration> = {
  ...controlThrough011,
  "013-source-cache-revision": controlSourceCacheRevisionMigration,
};

const controlThrough014: Record<string, Migration> = {
  ...controlThrough013,
  "014-context-read-grants": controlContextReadGrantsMigration,
};

const controlThrough015: Record<string, Migration> = {
  ...controlThrough014,
  "015-observed-work-saga": controlObservedWorkMigration,
};

const controlThrough016: Record<string, Migration> = {
  ...controlThrough015,
  "016-ingest-reservation-history": controlIngestReservationHistoryMigration,
};

const controlThrough018: Record<string, Migration> = {
  ...controlThrough016,
  "017-planned-local-slot-upgrades": controlPlannedLocalSlotUpgradesMigration,
  "018-admitted-upload-continuations":
    controlAdmittedUploadContinuationsMigration,
};

async function migrateThrough009(db: wr<Kysely<ControlSchema>>): Promise<void> {
  const result = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return controlThrough009;
      },
    },
  }).migrateToLatest();
  if (result.error !== undefined) throw result.error;
}

async function migrateDown(db: wr<Kysely<ControlSchema>>): Promise<void> {
  const result = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return controlThrough018;
      },
    },
  }).migrateDown();
  if (result.error !== undefined) throw result.error;
}

test("migration 010 preserves control 009, binds source links to one actor, and refuses destructive down", async () => {
  const db = await openControlDatabase(
    `file:${join(await tempDir("telephone-source-link-migration-"), "control.db")}`,
  );
  databases.push(db);
  await migrateThrough009(db);

  const now = "2026-10-02T00:00:00.000Z";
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
  await db
    .insertInto("ingest_devices")
    .values([
      {
        id: "registration-a",
        user_id: "user-a",
        installation_id: "installation-a",
        created_at: now,
        revoked_at: null,
      },
      {
        id: "registration-b",
        user_id: "user-b",
        installation_id: "installation-b",
        created_at: now,
        revoked_at: null,
      },
    ])
    .execute();

  const legacyRows =
    await sql`SELECT id, user_id, installation_id FROM ingest_devices ORDER BY id`.execute(
      db,
    );
  const users = await sql`SELECT id, email FROM "user" ORDER BY id`.execute(db);
  const sessions =
    await sql`SELECT id, userId, token FROM "session" ORDER BY id`.execute(db);
  const groups = await db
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
  ).toEqual([...Object.keys(controlThrough009)]);

  await migrateControl(db);
  expect(
    (
      await sql`SELECT id, user_id, installation_id FROM ingest_devices ORDER BY id`.execute(
        db,
      )
    ).rows,
  ).toEqual(legacyRows.rows);
  expect(
    (await sql`SELECT id, email FROM "user" ORDER BY id`.execute(db)).rows,
  ).toEqual(users.rows);
  expect(
    (await sql`SELECT id, userId, token FROM "session" ORDER BY id`.execute(db))
      .rows,
  ).toEqual(sessions.rows);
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
  ).toEqual(groups);
  expect(
    await db
      .selectFrom("paid_groups")
      .select("source_cache_revision")
      .execute(),
  ).toEqual([{ source_cache_revision: 0 }]);
  expect(
    (await sql`SELECT * FROM owner_source_connections`.execute(db)).rows,
  ).toEqual([]);
  expect(
    (await sql`SELECT * FROM device_source_links`.execute(db)).rows,
  ).toEqual([]);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  const historyAfter = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(historyAfter.rows.slice(0, historyBefore.rows.length)).toEqual(
    historyBefore.rows,
  );
  expect(historyAfter.rows.map((row: r<{ name: string }>) => row.name)).toEqual(
    [
      ...Object.keys(controlThrough009),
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
  const historyBeforeCurrentDown = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  const historyAfter018Down = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return controlThrough018;
      },
    },
  }).migrateDown();
  if (historyAfter018Down.error !== undefined) throw historyAfter018Down.error;
  const historyAfter018 = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(historyAfter018.rows).toEqual(
    historyBeforeCurrentDown.rows.slice(0, -1),
  );
  expect(historyAfter018.rows.at(-1)?.name).toBe(
    "017-planned-local-slot-upgrades",
  );
  const historyAfter017Down = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return controlThrough018;
      },
    },
  }).migrateDown();
  if (historyAfter017Down.error !== undefined) throw historyAfter017Down.error;
  const historyAfter017 = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(historyAfter017.rows).toEqual(historyAfter018.rows.slice(0, -1));
  expect(historyAfter017.rows.at(-1)?.name).toBe(
    "016-ingest-reservation-history",
  );
  const historyDown016 = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return controlThrough016;
      },
    },
  }).migrateDown();
  if (historyDown016.error !== undefined) throw historyDown016.error;
  const historyAfter016Down = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(historyAfter016Down.rows).toEqual(historyAfter017.rows.slice(0, -1));
  expect(historyAfter016Down.rows.at(-1)?.name).toBe("015-observed-work-saga");
  const contextDown = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return controlThrough015;
      },
    },
  }).migrateDown();
  if (contextDown.error !== undefined) throw contextDown.error;
  const historyAfterContextDown = await sql<{
    name: string;
  }>`SELECT name FROM kysely_migration ORDER BY name`.execute(db);
  expect(
    historyAfterContextDown.rows.map((row: r<{ name: string }>) => row.name),
  ).toEqual([...Object.keys(controlThrough014)]);

  const connectionValues = [
    {
      id: "connection-a",
      user_id: "user-a",
      network: "whatsapp",
      account_id: "account-a",
    },
    {
      id: "connection-b",
      user_id: "user-b",
      network: "whatsapp",
      account_id: "account-a",
    },
  ];
  for (const row of connectionValues) {
    await sql`INSERT INTO owner_source_connections (id, user_id, network, account_id)
      VALUES (${row.id}, ${row.user_id}, ${row.network}, ${row.account_id})`.execute(
      db,
    );
  }
  const localConnectionId = "0123456789abcdef0123456789abcdef0123456789abcdef";
  const epoch = "abcdef0123456789abcdef0123456789abcdef0123456789";
  await sql`INSERT INTO device_source_links
    (id, user_id, registration_id, owner_connection_id, network, account_id,
     local_connection_id, link_epoch)
    VALUES ('link-a', 'user-a', 'registration-a', 'connection-a', 'whatsapp',
      'account-a', ${localConnectionId}, ${epoch}),
      ('link-b', 'user-b', 'registration-b', 'connection-b', 'whatsapp',
      'account-a', ${localConnectionId}, ${epoch})`.execute(db);

  await expect(
    sql`INSERT INTO owner_source_connections (id, user_id, network, account_id)
      VALUES ('connection-a-duplicate', 'user-a', 'whatsapp', 'account-a')`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO device_source_links
      (id, user_id, registration_id, owner_connection_id, network, account_id,
       local_connection_id, link_epoch)
      VALUES ('link-duplicate', 'user-a', 'registration-a', 'connection-a', 'whatsapp',
        'account-a', ${localConnectionId}, ${epoch})`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO device_source_links
      (id, user_id, registration_id, owner_connection_id, network, account_id,
       local_connection_id, link_epoch)
      VALUES ('link-foreign-device', 'user-a', 'registration-b', 'connection-a', 'whatsapp',
        'account-a', ${localConnectionId}, ${epoch})`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO device_source_links
      (id, user_id, registration_id, owner_connection_id, network, account_id,
       local_connection_id, link_epoch)
      VALUES ('link-foreign-owner', 'user-a', 'registration-a', 'connection-b', 'whatsapp',
        'account-a', ${localConnectionId}, ${epoch})`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO device_source_links
      (id, user_id, registration_id, owner_connection_id, network, account_id,
       local_connection_id, link_epoch)
      VALUES ('link-owner-account-mismatch', 'user-a', 'registration-a', 'connection-a',
        'whatsapp', 'account-other', ${localConnectionId}, ${epoch})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO device_source_links
      (id, user_id, registration_id, owner_connection_id, network, account_id,
       local_connection_id, link_epoch)
      VALUES ('link-owner-network-mismatch', 'user-a', 'registration-a', 'connection-a',
        'instagram', 'account-a', ${localConnectionId}, ${epoch})`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO owner_source_connections (id, user_id, network, account_id)
      VALUES ('connection-bad-network', 'user-a', 'unknown', 'account-other')`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO owner_source_connections (id, user_id, network, account_id)
      VALUES ('connection-long-account', 'user-a', 'whatsapp', ${"a".repeat(257)})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO device_source_links
      (id, user_id, registration_id, owner_connection_id, network, account_id,
       local_connection_id, link_epoch)
      VALUES ('link-bad-epoch', 'user-a', 'registration-a', 'connection-a', 'whatsapp',
        'account-other', ${localConnectionId}, 'bad-epoch')`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO device_source_links
      (id, user_id, registration_id, owner_connection_id, network, account_id,
       local_connection_id, link_epoch)
      VALUES ('link-bad-connection-id', 'user-a', 'registration-a', 'connection-a', 'whatsapp',
        'account-other', 'bad-connection', ${epoch})`.execute(db),
  ).rejects.toThrow();

  const connectionsBeforeDown =
    await sql`SELECT * FROM owner_source_connections ORDER BY id`.execute(db);
  const linksBeforeDown =
    await sql`SELECT * FROM device_source_links ORDER BY id`.execute(db);
  const historyBeforeDown = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  await migrateDown(db);
  const historyAfter014Down = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(historyAfter014Down.rows).toEqual(historyBeforeDown.rows.slice(0, -1));
  expect(
    (
      await sql<{
        name: string;
      }>`SELECT name FROM pragma_table_info('paid_groups')`.execute(db)
    ).rows.map((row: r<{ name: string }>) => row.name),
  ).toContain("source_cache_revision");
  await migrateDown(db);
  const historyAfter013Down = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(historyAfter013Down.rows).toEqual(
    historyAfter014Down.rows.slice(0, -1),
  );
  expect(
    (
      await sql<{
        name: string;
      }>`SELECT name FROM pragma_table_info('paid_groups')`.execute(db)
    ).rows.map((row: r<{ name: string }>) => row.name),
  ).not.toContain("source_cache_revision");
  expect(
    (
      await sql`SELECT name FROM kysely_migration WHERE name = '011-source-cache-rejection'`.execute(
        db,
      )
    ).rows,
  ).toHaveLength(1);
  await migrateDown(db);
  const historyAfter012Down = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(historyAfter012Down.rows).toEqual(
    historyAfter013Down.rows.slice(0, -1),
  );
  expect(
    (
      await sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ingest_reservations'`.execute(
        db,
      )
    ).rows,
  ).toHaveLength(0);
  await migrateDown(db);
  const historyAfter011Down = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(historyAfter011Down.rows).toEqual(
    historyAfter012Down.rows.slice(0, -1),
  );
  expect(
    (
      await sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'source_cache_rejections'`.execute(
        db,
      )
    ).rows,
  ).toHaveLength(0);

  const connectionsColumns =
    await sql`PRAGMA table_info(owner_source_connections)`.execute(db);
  const linksColumns =
    await sql`PRAGMA table_info(device_source_links)`.execute(db);
  await expect(migrateDown(db)).rejects.toThrow();
  expect(
    (await sql`SELECT * FROM owner_source_connections ORDER BY id`.execute(db))
      .rows,
  ).toEqual(connectionsBeforeDown.rows);
  expect(
    (await sql`SELECT * FROM device_source_links ORDER BY id`.execute(db)).rows,
  ).toEqual(linksBeforeDown.rows);
  expect(
    (await sql`PRAGMA table_info(owner_source_connections)`.execute(db)).rows,
  ).toEqual(connectionsColumns.rows);
  expect(
    (await sql`PRAGMA table_info(device_source_links)`.execute(db)).rows,
  ).toEqual(linksColumns.rows);
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(historyAfter011Down.rows);

  await migrateControl(db);
  expect(
    (await sql`SELECT * FROM owner_source_connections ORDER BY id`.execute(db))
      .rows,
  ).toEqual(connectionsBeforeDown.rows);
  expect(
    (await sql`SELECT * FROM device_source_links ORDER BY id`.execute(db)).rows,
  ).toEqual(linksBeforeDown.rows);
  const historyAfterReupgrade = await sql<{
    name: string;
    timestamp: number;
  }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db);
  expect(historyAfterReupgrade.rows.slice(0, -8)).toEqual(
    historyAfter011Down.rows,
  );
  expect(
    historyAfterReupgrade.rows
      .slice(-8)
      .map((row: r<{ name: string }>) => row.name),
  ).toEqual([
    "011-source-cache-rejection",
    "012-ingest-reservations",
    "013-source-cache-revision",
    "014-context-read-grants",
    "015-observed-work-saga",
    "016-ingest-reservation-history",
    "017-planned-local-slot-upgrades",
    "018-admitted-upload-continuations",
  ]);
});
