import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  Migrator,
  sql,
  type Kysely,
  type Migration,
  type RawBuilder,
} from "kysely";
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
const through016: Record<string, Migration> = {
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
  "014-context-read-grants": controlContextReadGrantsMigration,
  "015-observed-work-saga": controlObservedWorkMigration,
  "016-ingest-reservation-history": controlIngestReservationHistoryMigration,
};
const through017 = {
  ...through016,
  "017-planned-local-slot-upgrades": controlPlannedLocalSlotUpgradesMigration,
};
const through018 = {
  ...through017,
  "018-admitted-upload-continuations":
    controlAdmittedUploadContinuationsMigration,
};

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  databases.length = 0;
  directories.length = 0;
});

async function databasePath(): Promise<string> {
  const directory = await makeTempDir("telephone-planned-upgrade-");
  directories.push(directory);
  return "file:" + join(directory, "control.db");
}

async function open(
  path: r<string> | undefined = undefined,
): Promise<Kysely<ControlSchema>> {
  const databaseUrl = path ?? (await databasePath());
  const db = await openControlDatabase(databaseUrl);
  databases.push(db);
  return db;
}

async function migrateThrough016(db: wr<Kysely<ControlSchema>>): Promise<void> {
  const result = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return through016;
      },
    },
  }).migrateToLatest();
  if (result.error !== undefined) throw result.error;
}

async function migrateDownTo016(db: wr<Kysely<ControlSchema>>): Promise<void> {
  const result = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return through017;
      },
    },
  }).migrateDown();
  if (result.error !== undefined) throw result.error;
}

async function migrateDown018(db: wr<Kysely<ControlSchema>>): Promise<void> {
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

async function seedExistingGraph(db: wr<Kysely<ControlSchema>>): Promise<void> {
  const statements = [
    `INSERT INTO tenants (tenant_id,database_name,schema_version,ready,updated_at) VALUES ('tenant-a','tenant-a-db',15,1,'2026-10-03T01:23:45.123Z')`,
    `INSERT INTO ingest_worker_slots (id,worker_id,machine_id,volume_id,resource_generation,worker_origin,wss_path,lifecycle_authority_id,clean_receipt_id,verified_at,credential_digest,state) VALUES ('slot-a','worker-a','machine-a','volume-a',4,'https://worker.example','/ingest','authority-a','receipt-a','2026-10-03T01:23:45.123Z','${"a".repeat(64)}','active')`,
    `INSERT INTO ingest_reservations (id,tenant_id,slot_id,resource_payload,state,worker_fence,created_at,expires_at,activation_receipt,metadata_count) VALUES ('reservation-a','tenant-a','slot-a','{"resource":"existing"}','active',9,'2026-10-03T01:23:45.123Z','2026-10-03T01:28:45.123Z','activation-a',2)`,
  ];
  for (const statement of statements) await sql.raw(statement).execute(db);
}

const existingTables = [
  "tenants",
  "ingest_worker_slots",
  "ingest_reservations",
];

async function existingRows(db: r<Kysely<ControlSchema>>) {
  const result: Record<string, unknown[]> = {};
  for (const table of existingTables)
    result[table] = (
      await sql`SELECT * FROM ${sql.table(table)} ORDER BY rowid`.execute(db)
    ).rows;
  return result;
}

async function existingSchema(db: r<Kysely<ControlSchema>>) {
  return (
    await sql<{
      type: string;
      name: string;
      tbl_name: string;
      sql: string | null;
    }>`SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT IN ('planned_local_slot_upgrades','planned_local_slot_upgrades_progress','admitted_upload_continuations','admitted_upload_continuations_immutable','admitted_upload_continuation_sockets','admitted_upload_continuation_sockets_immutable','admitted_upload_continuation_suggestion_attempts','admitted_upload_continuation_suggestion_attempts_immutable','batch_terminal_continuation_acceptances','batch_terminal_continuation_acceptances_immutable') ORDER BY type,name`.execute(
      db,
    )
  ).rows;
}

async function existingForeignKeys(db: r<Kysely<ControlSchema>>) {
  const result: Record<string, unknown[]> = {};
  for (const table of existingTables)
    result[table] = (
      await sql`PRAGMA foreign_key_list(${sql.id(table)})`.execute(db)
    ).rows;
  return result;
}

type UpgradeRow = ControlSchema["planned_local_slot_upgrades"];

function upgradeRow(): UpgradeRow {
  const digest = "b".repeat(64);
  return {
    upgrade_id: "upgrade-arbitrary-42",
    run_id: "run-arbitrary-73",
    actor_id: "actor-arbitrary-11",
    group_id: "group-arbitrary-22",
    tenant_id: "tenant-arbitrary-33",
    owner_database_name: "owner-db-arbitrary",
    slot_id: "slot-arbitrary-44",
    phase: "slot_quarantined",
    old_resource_payload: '{"old":"resource"}',
    owner_root_path: "/tmp/owner-root-arbitrary",
    journal_path: "/tmp/journal-arbitrary",
    mode_marker_path: "/tmp/mode-arbitrary",
    old_worker_origin: "https://old-worker.example",
    control_origin: "https://control.example",
    old_wss_path: "/old-ingest",
    old_lifecycle_authority_id: "old-authority-arbitrary",
    old_clean_receipt_id: "old-receipt-arbitrary",
    parent_session_id: "parent-session-arbitrary",
    old_credential_digest: digest,
    handoff_sha256: digest,
    claim_sha256: digest,
    tls_ca_der_sha256: digest,
    control_tls_leaf_der_sha256: digest,
    worker_tls_leaf_der_sha256: digest,
    journal_prefix_sha256: digest,
    mode_marker_sha256: digest,
    historical_acceptance_bindings_sha256: digest,
    unresolved_batch_body_sha256: digest,
    unresolved_batch_evidence_sha256: digest,
    old_owner_registry_digest: digest,
    new_owner_registry_digest: "c".repeat(64),
    old_verified_at: "2026-10-03T01:23:45.123Z",
    parent_exit_code: 0,
    owner_close_completed: 1,
    owner_root_absent: 1,
    journal_device: 81,
    journal_inode: 901,
    journal_byte_length: 12345,
    known_calls: 3,
    unknown_calls: 0,
    in_flight_calls: 0,
    remaining_calls: 8,
    provider_call_cap: 11,
    historical_acceptance_count: 2,
    historical_acceptance_ids_payload: '["historical-a","historical-b"]',
    unresolved_batch_id: "unresolved-batch-arbitrary",
    created_at: "2026-10-03T01:24:45.123Z",
    candidate_resource_payload: null,
    candidate_worker_origin: null,
    candidate_control_origin: null,
    candidate_wss_path: null,
    candidate_lifecycle_authority_id: null,
    candidate_creation_receipt_id: null,
    candidate_clean_receipt_id: null,
    candidate_credential_digest: null,
    candidate_verification_digest: null,
    candidate_verified_at: null,
    published_at: null,
  };
}

async function insertUpgrade(
  db: wr<Kysely<ControlSchema>>,
  row: r<Record<string, unknown>>,
): Promise<void> {
  const columns: string[] = [];
  const values: unknown[] = [];
  for (const entry of Object.entries(row)) {
    columns.push(entry[0]);
    values.push(entry[1]);
  }
  const columnRefs = columns.map((key: r<string>) => sql.ref(key));
  const valueFragments: RawBuilder<unknown>[] = [];
  for (const value of values) valueFragments.push(sql`${value}`);
  await sql`
    INSERT INTO planned_local_slot_upgrades (${sql.join(columnRefs)})
    VALUES (${sql.join(valueFragments)})
  `.execute(db);
}

test("017 and 018 upgrade a populated 016 control database without changing its prior graph or catalog", async () => {
  const path = await databasePath();
  const db = await open(path);
  await migrateThrough016(db);
  await seedExistingGraph(db);
  const beforeRows = await existingRows(db);
  const beforeSchema = await existingSchema(db);
  const beforeForeignKeys = await existingForeignKeys(db);

  await migrateControl(db);

  expect(await existingRows(db)).toEqual(beforeRows);
  expect(await existingSchema(db)).toEqual(beforeSchema);
  expect(await existingForeignKeys(db)).toEqual(beforeForeignKeys);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  expect(
    (
      await sql<{
        type: string;
        name: string;
        tbl_name: string;
      }>`SELECT type,name,tbl_name FROM sqlite_schema WHERE name IN ('planned_local_slot_upgrades','planned_local_slot_upgrades_progress','admitted_upload_continuations','admitted_upload_continuations_immutable','admitted_upload_continuation_sockets','admitted_upload_continuation_sockets_immutable','admitted_upload_continuation_suggestion_attempts','admitted_upload_continuation_suggestion_attempts_immutable','batch_terminal_continuation_acceptances','batch_terminal_continuation_acceptances_immutable') ORDER BY type,name`.execute(
        db,
      )
    ).rows,
  ).toEqual([
    {
      type: "table",
      name: "admitted_upload_continuation_sockets",
      tbl_name: "admitted_upload_continuation_sockets",
    },
    {
      type: "table",
      name: "admitted_upload_continuation_suggestion_attempts",
      tbl_name: "admitted_upload_continuation_suggestion_attempts",
    },
    {
      type: "table",
      name: "admitted_upload_continuations",
      tbl_name: "admitted_upload_continuations",
    },
    {
      type: "table",
      name: "batch_terminal_continuation_acceptances",
      tbl_name: "batch_terminal_continuation_acceptances",
    },
    {
      type: "table",
      name: "planned_local_slot_upgrades",
      tbl_name: "planned_local_slot_upgrades",
    },
    {
      type: "trigger",
      name: "admitted_upload_continuation_sockets_immutable",
      tbl_name: "admitted_upload_continuation_sockets",
    },
    {
      type: "trigger",
      name: "admitted_upload_continuation_suggestion_attempts_immutable",
      tbl_name: "admitted_upload_continuation_suggestion_attempts",
    },
    {
      type: "trigger",
      name: "admitted_upload_continuations_immutable",
      tbl_name: "admitted_upload_continuations",
    },
    {
      type: "trigger",
      name: "batch_terminal_continuation_acceptances_immutable",
      tbl_name: "batch_terminal_continuation_acceptances",
    },
    {
      type: "trigger",
      name: "planned_local_slot_upgrades_progress",
      tbl_name: "planned_local_slot_upgrades",
    },
  ]);
  expect(
    (
      await sql<{
        name: string;
      }>`SELECT name FROM kysely_migration WHERE name IN ('017-planned-local-slot-upgrades','018-admitted-upload-continuations') ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual([
    { name: "017-planned-local-slot-upgrades" },
    { name: "018-admitted-upload-continuations" },
  ]);

  await db.destroy();
  databases.splice(databases.indexOf(db), 1);
  const reopened = await open(path);
  expect(await existingRows(reopened)).toEqual(beforeRows);
  expect((await sql`PRAGMA foreign_key_check`.execute(reopened)).rows).toEqual(
    [],
  );
  expect(
    (
      await sql`SELECT name FROM sqlite_schema WHERE name='planned_local_slot_upgrades'`.execute(
        reopened,
      )
    ).rows,
  ).toHaveLength(1);
});

test("upgrade call counts accept arbitrary conserved values and reject unknown, in-flight, or inconsistent counts", async () => {
  const db = await open();
  await migrateControl(db);
  const valid = upgradeRow();
  await insertUpgrade(db, valid);

  const unknown = {
    ...upgradeRow(),
    upgrade_id: "unknown",
    run_id: "unknown-run",
    unknown_calls: 1,
    remaining_calls: 7,
  };
  await expect(insertUpgrade(db, unknown)).rejects.toThrow();
  const inFlight = {
    ...upgradeRow(),
    upgrade_id: "in-flight",
    run_id: "in-flight-run",
    in_flight_calls: 1,
    remaining_calls: 7,
  };
  await expect(insertUpgrade(db, inFlight)).rejects.toThrow();
  const inconsistent = {
    ...upgradeRow(),
    upgrade_id: "inconsistent",
    run_id: "inconsistent-run",
    remaining_calls: 7,
  };
  await expect(insertUpgrade(db, inconsistent)).rejects.toThrow();
  expect(
    (
      await sql<{
        known_calls: number;
        remaining_calls: number;
        provider_call_cap: number;
      }>`SELECT known_calls,remaining_calls,provider_call_cap FROM planned_local_slot_upgrades WHERE upgrade_id='upgrade-arbitrary-42'`.execute(
        db,
      )
    ).rows,
  ).toEqual([{ known_calls: 3, remaining_calls: 8, provider_call_cap: 11 }]);
});

test("upgrade publication advances monotonically while keeping its identity immutable", async () => {
  const db = await open();
  await migrateControl(db);
  await insertUpgrade(db, upgradeRow());

  await expect(
    sql`UPDATE planned_local_slot_upgrades SET phase='candidate_verified' WHERE upgrade_id='upgrade-arbitrary-42'`.execute(
      db,
    ),
  ).rejects.toThrow(
    "Planned local upgrade permits only exact monotonic publication",
  );
  await expect(
    sql`UPDATE planned_local_slot_upgrades SET actor_id='changed-actor' WHERE upgrade_id='upgrade-arbitrary-42'`.execute(
      db,
    ),
  ).rejects.toThrow(
    "Planned local upgrade permits only exact monotonic publication",
  );

  await sql`UPDATE planned_local_slot_upgrades SET phase='candidate_created',candidate_resource_payload='{"new":"resource"}',candidate_worker_origin='https://new-worker.example',candidate_control_origin='https://new-control.example',candidate_wss_path='/new-ingest',candidate_lifecycle_authority_id='new-authority',candidate_creation_receipt_id='creation-receipt',candidate_credential_digest=${"d".repeat(64)} WHERE upgrade_id='upgrade-arbitrary-42'`.execute(
    db,
  );
  await expect(
    sql`UPDATE planned_local_slot_upgrades SET candidate_lifecycle_authority_id='changed-authority' WHERE upgrade_id='upgrade-arbitrary-42'`.execute(
      db,
    ),
  ).rejects.toThrow(
    "Planned local upgrade permits only exact monotonic publication",
  );
  await sql`UPDATE planned_local_slot_upgrades SET phase='candidate_verified',candidate_clean_receipt_id='new-clean-receipt',candidate_verification_digest=${"e".repeat(64)},candidate_verified_at='2026-10-03T01:25:45.123Z' WHERE upgrade_id='upgrade-arbitrary-42'`.execute(
    db,
  );
  await sql`UPDATE planned_local_slot_upgrades SET phase='published',published_at='2026-10-03T01:26:45.123Z' WHERE upgrade_id='upgrade-arbitrary-42'`.execute(
    db,
  );
  expect(
    (
      await sql<{
        phase: string;
        candidate_clean_receipt_id: string;
        published_at: string;
      }>`SELECT phase,candidate_clean_receipt_id,published_at FROM planned_local_slot_upgrades WHERE upgrade_id='upgrade-arbitrary-42'`.execute(
        db,
      )
    ).rows,
  ).toEqual([
    {
      phase: "published",
      candidate_clean_receipt_id: "new-clean-receipt",
      published_at: "2026-10-03T01:26:45.123Z",
    },
  ]);
});

test("nonempty upgrade history blocks migration down, while explicit deletion permits it", async () => {
  const db = await open();
  await migrateControl(db);
  await migrateDown018(db);
  expect(
    (
      await sql`SELECT name FROM sqlite_schema WHERE name IN ('admitted_upload_continuations','admitted_upload_continuations_immutable','admitted_upload_continuation_sockets','admitted_upload_continuation_sockets_immutable','admitted_upload_continuation_suggestion_attempts','admitted_upload_continuation_suggestion_attempts_immutable','batch_terminal_continuation_acceptances','batch_terminal_continuation_acceptances_immutable')`.execute(
        db,
      )
    ).rows,
  ).toEqual([]);
  await insertUpgrade(db, upgradeRow());

  await expect(migrateDownTo016(db)).rejects.toThrow(
    "Cannot remove planned local upgrade history",
  );
  expect(
    (await sql`SELECT upgrade_id FROM planned_local_slot_upgrades`.execute(db))
      .rows,
  ).toHaveLength(1);

  await sql`DELETE FROM planned_local_slot_upgrades WHERE upgrade_id='upgrade-arbitrary-42'`.execute(
    db,
  );
  await migrateDownTo016(db);
  expect(
    (
      await sql`SELECT name FROM sqlite_schema WHERE name IN ('planned_local_slot_upgrades','planned_local_slot_upgrades_progress','admitted_upload_continuations','admitted_upload_continuations_immutable','admitted_upload_continuation_sockets','admitted_upload_continuation_sockets_immutable','admitted_upload_continuation_suggestion_attempts','admitted_upload_continuation_suggestion_attempts_immutable','batch_terminal_continuation_acceptances','batch_terminal_continuation_acceptances_immutable')`.execute(
        db,
      )
    ).rows,
  ).toEqual([]);
  expect(
    (
      await sql`SELECT name FROM kysely_migration WHERE name='017-planned-local-slot-upgrades'`.execute(
        db,
      )
    ).rows,
  ).toEqual([]);
});
