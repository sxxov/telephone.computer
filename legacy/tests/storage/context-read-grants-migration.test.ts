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
const timestamp = "2026-10-03T01:23:45.123Z";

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

const through013: Record<string, Migration> = {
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
  "013-source-cache-revision": controlSourceCacheRevisionMigration,
};
const through014: Record<string, Migration> = {
  ...through013,
  "014-context-read-grants": controlContextReadGrantsMigration,
};
const through015: Record<string, Migration> = {
  ...through014,
  "015-observed-work-saga": controlObservedWorkMigration,
};
const through016: Record<string, Migration> = {
  ...through015,
  "016-ingest-reservation-history": controlIngestReservationHistoryMigration,
};
const through018: Record<string, Migration> = {
  ...through016,
  "017-planned-local-slot-upgrades": controlPlannedLocalSlotUpgradesMigration,
  "018-admitted-upload-continuations":
    controlAdmittedUploadContinuationsMigration,
};

async function migrate(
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

async function migrateDown(db: wr<Kysely<ControlSchema>>): Promise<void> {
  const result = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return through018;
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
    SELECT type,name,tbl_name,sql FROM sqlite_master
    WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name
  `.execute(db)
  ).rows;
}

async function insertLegacyRows(db: wr<Kysely<ControlSchema>>): Promise<void> {
  await sql`INSERT INTO "user" (id,name,email,"emailVerified",image,"createdAt","updatedAt")
    VALUES ('actor-a','Actor A','actor@example.test',1,NULL,${timestamp},${timestamp})`.execute(
    db,
  );
  await sql`INSERT INTO tenants (tenant_id,database_name,schema_version,ready,updated_at)
    VALUES ('owner-a','owner-a-db',13,1,${timestamp})`.execute(db);
  await sql`INSERT INTO ingest_worker_slots
    (id,worker_id,machine_id,volume_id,resource_generation,worker_origin,wss_path,
     lifecycle_authority_id,clean_receipt_id,verified_at,credential_digest,state)
    VALUES ('slot-a','worker-a','machine-a','volume-a',1,'https://worker.example',
      '/ingest','authority-a','receipt-a',${timestamp},${"a".repeat(64)},'active')`.execute(
    db,
  );
  await sql`INSERT INTO ingest_reservations
    (id,tenant_id,slot_id,resource_payload,state,worker_fence,created_at,expires_at,activation_receipt,metadata_count)
    VALUES ('reservation-a','owner-a','slot-a','{"worker":"worker-a"}','active',1,
      ${timestamp},'2026-10-03T01:28:45.123Z','activation-a',7)`.execute(db);
  await sql`INSERT INTO ingest_reservation_requests
    (actor_id,operation_id,reservation_id,request_payload,scope_payload,created_at)
    VALUES ('actor-a','operation-a','reservation-a','{"keep":true}','{"scope":"old"}',${timestamp})`.execute(
    db,
  );
  await sql`INSERT INTO ingest_tickets
    (id,reservation_id,actor_id,operation_id,scope_payload,ticket_digest,issued_at,expires_at)
    VALUES ('upload-ticket','reservation-a','actor-a','operation-a','{"scope":"old"}',${"b".repeat(64)},
      ${timestamp},'2026-10-03T01:24:15.123Z')`.execute(db);
  await sql`INSERT INTO ingest_stage_admissions
    (id,reservation_id,ticket_id,operation_id,declaration_payload,grant_payload,issued_at,expires_at)
    VALUES ('stage-a','reservation-a','upload-ticket','stage-op','{"keep":true}','{"grant":true}',
      ${timestamp},'2026-10-03T01:24:15.123Z')`.execute(db);
}

test("physical control 013 to 014 preserves every old row and reservation metadata count", async () => {
  const db = await openControlDatabase(
    `file:${join(await tempDir("telephone-context-grants-"), "control.db")}`,
  );
  databases.push(db);
  await migrate(db, through013);
  await insertLegacyRows(db);
  const oldTables = [
    "tenants",
    "ingest_worker_slots",
    "ingest_reservations",
    "ingest_reservation_requests",
    "ingest_tickets",
    "ingest_stage_admissions",
  ] as const;
  const before = new Map<string, unknown[]>();
  for (const table of oldTables)
    before.set(
      table,
      (await sql`SELECT * FROM ${sql.table(table)} ORDER BY rowid`.execute(db))
        .rows,
    );
  const oldHistory = (
    await sql<{
      name: string;
      timestamp: number;
    }>`SELECT name,timestamp FROM kysely_migration ORDER BY name`.execute(db)
  ).rows;

  await migrate(db, through014);
  await migrate(db, through014);
  for (const table of oldTables)
    expect(
      (await sql`SELECT * FROM ${sql.table(table)} ORDER BY rowid`.execute(db))
        .rows,
    ).toEqual(before.get(table) ?? []);
  expect(
    (
      await sql`SELECT metadata_count FROM ingest_reservations WHERE id='reservation-a'`.execute(
        db,
      )
    ).rows,
  ).toEqual([{ metadata_count: 7 }]);
  expect(
    (await sql`SELECT * FROM ingest_context_usage`.execute(db)).rows,
  ).toEqual([]);
  expect(
    (
      await sql`SELECT name,timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows.slice(0, oldHistory.length),
  ).toEqual(oldHistory);
  expect(
    (
      await sql<{
        name: string;
      }>`SELECT name FROM kysely_migration ORDER BY name`.execute(db)
    ).rows.at(-1)?.name,
  ).toBe("014-context-read-grants");
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
});

test("latest registry opens and repeats control 018, and current/016/015 down/up is safe", async () => {
  const path = `file:${join(await tempDir("telephone-context-latest-"), "control.db")}`;
  let db = await openControlDatabase(path);
  databases.push(db);
  await migrateControl(db);
  await migrateControl(db);
  expect(
    (
      await sql<{
        name: string;
      }>`SELECT name FROM kysely_migration ORDER BY name`.execute(db)
    ).rows.at(-1)?.name,
  ).toBe("018-admitted-upload-continuations");
  expect(
    (await sql`PRAGMA table_info(ingest_context_calls)`.execute(db)).rows
      .length,
  ).toBeGreaterThan(0);
  databases.pop();
  await db.destroy();
  db = await openControlDatabase(path);
  databases.push(db);
  await migrateControl(db);
  expect(
    (
      await sql<{
        name: string;
      }>`SELECT name FROM kysely_migration ORDER BY name`.execute(db)
    ).rows.at(-1)?.name,
  ).toBe("018-admitted-upload-continuations");
  await migrateDown(db);
  expect(
    (
      await sql<{
        name: string;
      }>`SELECT name FROM kysely_migration ORDER BY name`.execute(db)
    ).rows.at(-1)?.name,
  ).toBe("017-planned-local-slot-upgrades");
  await migrateDown(db);
  expect(
    (
      await sql<{
        name: string;
      }>`SELECT name FROM kysely_migration ORDER BY name`.execute(db)
    ).rows.at(-1)?.name,
  ).toBe("016-ingest-reservation-history");
  await migrateDown(db);
  expect(
    (
      await sql<{
        name: string;
      }>`SELECT name FROM kysely_migration ORDER BY name`.execute(db)
    ).rows.at(-1)?.name,
  ).toBe("015-observed-work-saga");
  await migrateDown(db);
  expect(
    (
      await sql<{
        name: string;
      }>`SELECT name FROM kysely_migration ORDER BY name`.execute(db)
    ).rows.at(-1)?.name,
  ).toBe("014-context-read-grants");
  await migrate(db, through015);
  await migrate(db, through015);
  expect(
    (
      await sql<{
        name: string;
      }>`SELECT name FROM kysely_migration ORDER BY name`.execute(db)
    ).rows.at(-1)?.name,
  ).toBe("015-observed-work-saga");
});

test("014 binds request, reservation resource and call ticket lineage with physical uniqueness and state checks", async () => {
  const db = await openControlDatabase(
    `file:${join(await tempDir("telephone-context-constraints-"), "control.db")}`,
  );
  databases.push(db);
  await migrate(db, through014);
  await insertLegacyRows(db);
  await sql`INSERT INTO ingest_context_tickets
    (id,reservation_id,actor_id,operation_id,scope_payload,resource_payload,worker_fence,ticket_digest,issued_at,expires_at)
    VALUES ('context-ticket','reservation-a','actor-a','operation-a','{"scope":"derived"}',
      '{"worker":"worker-a"}',1,${"c".repeat(64)},${timestamp},'2026-10-03T01:24:15.123Z')`.execute(
    db,
  );
  await sql`INSERT INTO ingest_context_usage (reservation_id,call_count,reserved_bytes,reserved_ms)
    VALUES ('reservation-a',1,98304,5000)`.execute(db);
  await sql`INSERT INTO ingest_context_calls
    (call_id,ticket_id,reservation_id,ordinal,request_bytes,response_bytes,reserved_ms,authorized_at,expires_at,state)
    VALUES ('call-a','context-ticket','reservation-a',1,100,81920,5000,${timestamp},
      '2026-10-03T01:23:50.123Z','authorized')`.execute(db);
  const fkRows = (
    await sql<{ table: string; from: string; to: string }>`
    SELECT "table", "from", "to" FROM pragma_foreign_key_list('ingest_context_tickets')
  `.execute(db)
  ).rows;
  expect(fkRows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        table: "ingest_reservation_requests",
        from: "actor_id",
        to: "actor_id",
      }),
      expect.objectContaining({
        table: "ingest_reservation_requests",
        from: "operation_id",
        to: "operation_id",
      }),
      expect.objectContaining({
        table: "ingest_reservation_requests",
        from: "reservation_id",
        to: "reservation_id",
      }),
      expect.objectContaining({
        table: "ingest_reservations",
        from: "resource_payload",
        to: "resource_payload",
      }),
      expect.objectContaining({
        table: "ingest_reservations",
        from: "worker_fence",
        to: "worker_fence",
      }),
    ]),
  );
  const callFks = (
    await sql<{ table: string; from: string; to: string }>`
    SELECT "table", "from", "to" FROM pragma_foreign_key_list('ingest_context_calls')
  `.execute(db)
  ).rows;
  expect(callFks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        table: "ingest_context_tickets",
        from: "ticket_id",
        to: "id",
      }),
      expect.objectContaining({
        table: "ingest_context_tickets",
        from: "reservation_id",
        to: "reservation_id",
      }),
    ]),
  );
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);

  await expect(
    sql`INSERT INTO ingest_context_calls
    (call_id,ticket_id,reservation_id,ordinal,request_bytes,response_bytes,reserved_ms,authorized_at,expires_at,state)
    VALUES ('call-b','context-ticket','reservation-a',1,100,81920,5000,${timestamp},
      '2026-10-03T01:23:50.123Z','authorized')`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO ingest_context_calls
    (call_id,ticket_id,reservation_id,ordinal,request_bytes,response_bytes,reserved_ms,authorized_at,expires_at,state)
    VALUES ('call-b','context-ticket','reservation-a',2,100,81920,5000,${timestamp},
      '2026-10-03T01:23:50.123Z','authorized')`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO ingest_context_calls
    (call_id,ticket_id,reservation_id,ordinal,request_bytes,response_bytes,reserved_ms,authorized_at,expires_at,state)
    VALUES ('call-a','context-ticket','reservation-a',2,100,81920,5000,${timestamp},
      '2026-10-03T01:23:50.123Z','authorized')`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO ingest_context_tickets
    (id,reservation_id,actor_id,operation_id,scope_payload,resource_payload,worker_fence,ticket_digest,issued_at,expires_at)
    VALUES ('bad-ticket','reservation-a','actor-a','operation-a','{"scope":"x"}',
      '{"worker":"wrong"}',1,${"d".repeat(64)},${timestamp},'2026-10-03T01:24:15.123Z')`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO ingest_context_tickets
    (id,reservation_id,actor_id,operation_id,scope_payload,resource_payload,worker_fence,ticket_digest,issued_at,expires_at)
    VALUES ('wrong-request','reservation-a','actor-a','operation-other','{"scope":"x"}',
      '{"worker":"worker-a"}',1,${"e".repeat(64)},${timestamp},'2026-10-03T01:24:15.123Z')`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO ingest_context_tickets
    (id,reservation_id,actor_id,operation_id,scope_payload,resource_payload,worker_fence,ticket_digest,issued_at,expires_at)
    VALUES ('bad-fence','reservation-a','actor-a','operation-a','{"scope":"x"}',
      '{"worker":"worker-a"}',9007199254740992,${"f".repeat(64)},${timestamp},'2026-10-03T01:24:15.123Z')`.execute(
      db,
    ),
  ).rejects.toThrow();

  await sql`UPDATE ingest_context_calls SET state='settled',terminal_at='2026-10-03T01:23:46.123Z' WHERE call_id='call-a'`.execute(
    db,
  );
  expect(
    (
      await sql`SELECT count(*) AS count FROM ingest_context_calls WHERE reservation_id='reservation-a' AND state='authorized'`.execute(
        db,
      )
    ).rows,
  ).toEqual([{ count: 0 }]);
  await sql`INSERT INTO ingest_context_calls
    (call_id,ticket_id,reservation_id,ordinal,request_bytes,response_bytes,reserved_ms,authorized_at,expires_at,state)
    VALUES ('call-c','context-ticket','reservation-a',2,100,81920,5000,${timestamp},
      '2026-10-03T01:23:50.123Z','authorized')`.execute(db);
  await sql`UPDATE ingest_context_calls SET state='expired',terminal_at='2026-10-03T01:23:47.123Z' WHERE call_id='call-c'`.execute(
    db,
  );
  expect(
    (
      await sql`SELECT count(*) AS count FROM ingest_context_calls WHERE reservation_id='reservation-a' AND state='authorized'`.execute(
        db,
      )
    ).rows,
  ).toEqual([{ count: 0 }]);
  await sql`INSERT INTO ingest_context_calls
    (call_id,ticket_id,reservation_id,ordinal,request_bytes,response_bytes,reserved_ms,authorized_at,expires_at,state)
    VALUES ('call-d','context-ticket','reservation-a',3,100,81920,5000,${timestamp},
      '2026-10-03T01:23:50.123Z','authorized')`.execute(db);
  await expect(
    sql`INSERT INTO ingest_context_calls
    (call_id,ticket_id,reservation_id,ordinal,request_bytes,response_bytes,reserved_ms,authorized_at,expires_at,state)
    VALUES ('call-overlap','context-ticket','reservation-a',4,100,81920,5000,${timestamp},
      '2026-10-03T01:23:50.123Z','authorized')`.execute(db),
  ).rejects.toThrow();
  expect(
    (
      await sql`SELECT name FROM sqlite_master WHERE type='index' AND name='context_one_active_call'`.execute(
        db,
      )
    ).rows,
  ).toHaveLength(1);

  for (const invalid of [
    sql`UPDATE ingest_context_usage SET call_count=9 WHERE reservation_id='reservation-a'`,
    sql`UPDATE ingest_context_usage SET reserved_bytes=98305 WHERE reservation_id='reservation-a'`,
    sql`UPDATE ingest_context_usage SET reserved_ms=5001 WHERE reservation_id='reservation-a'`,
    sql`UPDATE ingest_context_calls SET ordinal=9007199254740992 WHERE call_id='call-c'`,
    sql`UPDATE ingest_context_calls SET request_bytes=16385 WHERE call_id='call-c'`,
    sql`UPDATE ingest_context_calls SET response_bytes=81919 WHERE call_id='call-c'`,
    sql`UPDATE ingest_context_calls SET reserved_ms=5001 WHERE call_id='call-c'`,
    sql`UPDATE ingest_context_calls SET state='other' WHERE call_id='call-c'`,
    sql`UPDATE ingest_context_calls SET state='cancelled' WHERE call_id='call-d'`,
  ])
    await expect(invalid.execute(db)).rejects.toThrow();
});

test("014 down refuses each captured context table before schema, counters or history change", async () => {
  for (const table of [
    "ingest_context_tickets",
    "ingest_context_calls",
    "ingest_context_usage",
  ] as const) {
    const db = await openControlDatabase(
      `file:${join(await tempDir(`telephone-context-down-${table}-`), "control.db")}`,
    );
    databases.push(db);
    await migrate(db, through014);
    await insertLegacyRows(db);
    if (table === "ingest_context_tickets" || table === "ingest_context_calls")
      await sql`INSERT INTO ingest_context_tickets
        (id,reservation_id,actor_id,operation_id,scope_payload,resource_payload,worker_fence,ticket_digest,issued_at,expires_at)
        VALUES ('context-ticket','reservation-a','actor-a','operation-a','{"scope":"derived"}',
          '{"worker":"worker-a"}',1,${"c".repeat(64)},${timestamp},'2026-10-03T01:24:15.123Z')`.execute(
        db,
      );
    if (table === "ingest_context_calls")
      await sql`INSERT INTO ingest_context_calls
        (call_id,ticket_id,reservation_id,ordinal,request_bytes,response_bytes,reserved_ms,authorized_at,expires_at,state)
        VALUES ('call-a','context-ticket','reservation-a',1,100,81920,5000,${timestamp},
          '2026-10-03T01:23:50.123Z','authorized')`.execute(db);
    if (table === "ingest_context_usage")
      await sql`INSERT INTO ingest_context_usage (reservation_id,call_count,reserved_bytes,reserved_ms)
        VALUES ('reservation-a',1,98304,5000)`.execute(db);
    const schemaBefore = await schemaSnapshot(db);
    const historyBefore = (
      await sql`SELECT name,timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows;
    const countBefore = (
      await sql`SELECT metadata_count FROM ingest_reservations WHERE id='reservation-a'`.execute(
        db,
      )
    ).rows;
    await expect(migrateDown(db)).rejects.toThrow(
      "Cannot remove captured context authority",
    );
    expect(await schemaSnapshot(db)).toEqual(schemaBefore);
    expect(
      (
        await sql`SELECT name,timestamp FROM kysely_migration ORDER BY name`.execute(
          db,
        )
      ).rows,
    ).toEqual(historyBefore);
    expect(
      (
        await sql`SELECT metadata_count FROM ingest_reservations WHERE id='reservation-a'`.execute(
          db,
        )
      ).rows,
    ).toEqual(countBefore);
  }
});

test("014 rolls back all new DDL and migration history when a later context table collides", async () => {
  const db = await openControlDatabase(
    `file:${join(await tempDir("telephone-context-rollback-"), "control.db")}`,
  );
  databases.push(db);
  await migrate(db, through013);
  await sql`CREATE TABLE ingest_context_calls (collision_marker TEXT NOT NULL)`.execute(
    db,
  );
  const schemaBefore = await schemaSnapshot(db);
  const historyBefore = (
    await sql`SELECT name,timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    )
  ).rows;
  await expect(migrate(db, through014)).rejects.toThrow();
  expect(await schemaSnapshot(db)).toEqual(schemaBefore);
  expect(
    (
      await sql`SELECT name,timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(historyBefore);
});
