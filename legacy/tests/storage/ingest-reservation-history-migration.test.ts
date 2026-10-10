import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  Migrator,
  RawNode,
  sql,
  type Kysely,
  type KyselyPlugin,
  type Migration,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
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
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";

const databases: Kysely<ControlSchema>[] = [];
const directories: string[] = [];
const graphTables = [
  "ingest_reservations",
  "ingest_reservation_requests",
  "ingest_tickets",
  "ingest_stage_admissions",
  "ingest_context_usage",
  "ingest_context_tickets",
  "ingest_context_calls",
];
const sagaTables = [
  "first_funding_claims",
  "group_work_attempts",
  "group_suggestion_receipts",
  "batch_terminal_acceptances",
];
const through015: Record<string, Migration> = {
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
};
const through016 = {
  ...through015,
  "016-ingest-reservation-history": controlIngestReservationHistoryMigration,
};

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  databases.length = 0;
  directories.length = 0;
});

async function databasePath(): Promise<string> {
  const directory = await makeTempDir("telephone-history-");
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
        return through016;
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
    }>`SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name`.execute(
      db,
    )
  ).rows;
}

async function rowSnapshot(db: r<Kysely<ControlSchema>>) {
  const snapshot: Record<string, unknown[]> = {};
  for (const name of [...graphTables, ...sagaTables])
    snapshot[name] = (
      await sql`SELECT * FROM ${sql.table(name)} ORDER BY rowid`.execute(db)
    ).rows;
  return snapshot;
}

async function foreignKeySnapshot(db: r<Kysely<ControlSchema>>) {
  const snapshot: Record<string, unknown[]> = {};
  for (const name of graphTables)
    snapshot[name] = (
      await sql`PRAGMA foreign_key_list(${sql.id(name)})`.execute(db)
    ).rows;
  return snapshot;
}

async function history(db: r<Kysely<ControlSchema>>) {
  return (
    await sql<{
      name: string;
      timestamp: number;
    }>`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(db)
  ).rows;
}

function failAtReplacementIdentityTrigger(
  onReach: r<() => void>,
): KyselyPlugin {
  return {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      if (
        RawNode.is(args.node) &&
        args.node.sqlFragments
          .join("")
          .startsWith("CREATE TRIGGER ingest_replacements_identity")
      ) {
        onReach();
        throw new Error("injected before replacement identity trigger");
      }
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      return args.result;
    },
  };
}

async function seedPopulated015(db: wr<Kysely<ControlSchema>>): Promise<void> {
  const statements = [
    `INSERT INTO "user" (id,name,email,"emailVerified",image,"createdAt","updatedAt") VALUES ('actor','Actor','actor@example.test',1,NULL,'2026-10-03T01:23:45.123Z','2026-10-03T01:23:45.123Z')`,
    `INSERT INTO tenants (tenant_id,database_name,schema_version,ready,updated_at) VALUES ('owner','owner-db',15,1,'2026-10-03T01:23:45.123Z'),('owner2','owner2-db',15,1,'2026-10-03T01:23:45.123Z')`,
    `INSERT INTO ingest_worker_slots (id,worker_id,machine_id,volume_id,resource_generation,worker_origin,wss_path,lifecycle_authority_id,clean_receipt_id,verified_at,credential_digest,state) VALUES ('slot','worker','machine','volume',1,'https://worker.example','/ingest','authority','receipt','2026-10-03T01:23:45.123Z','${"a".repeat(64)}','active'),('slot2','worker2','machine2','volume2',1,'https://worker.example','/ingest','authority2','receipt2','2026-10-03T01:23:45.123Z','${"d".repeat(64)}','active')`,
    `INSERT INTO ingest_reservations (id,tenant_id,slot_id,resource_payload,state,worker_fence,created_at,expires_at,activation_receipt,metadata_count) VALUES ('res','owner','slot','{"resource":"safe"}','active',1,'2026-10-03T01:23:45.123Z','2026-10-03T01:28:45.123Z','activation',7)`,
    `INSERT INTO ingest_reservation_requests (actor_id,operation_id,reservation_id,request_payload,scope_payload,created_at) VALUES ('actor','op','res','{"request":1}','{"scope":1}','2026-10-03T01:23:45.123Z')`,
    `INSERT INTO ingest_tickets (id,reservation_id,actor_id,operation_id,scope_payload,ticket_digest,issued_at,expires_at) VALUES ('upload','res','actor','op','{"scope":1}','${"b".repeat(64)}','2026-10-03T01:23:45.123Z','2026-10-03T01:24:15.123Z')`,
    `INSERT INTO ingest_stage_admissions (id,reservation_id,ticket_id,operation_id,declaration_payload,grant_payload,issued_at,expires_at) VALUES ('stage','res','upload','stage-op','{"decl":1}','{"grant":1}','2026-10-03T01:23:45.123Z','2026-10-03T01:24:15.123Z')`,
    `INSERT INTO ingest_context_usage (reservation_id,call_count,reserved_bytes,reserved_ms) VALUES ('res',1,98304,5000)`,
    `INSERT INTO ingest_context_tickets (id,reservation_id,actor_id,operation_id,scope_payload,resource_payload,worker_fence,ticket_digest,issued_at,expires_at) VALUES ('ctx','res','actor','op','{"scope":1}','{"resource":"safe"}',1,'${"c".repeat(64)}','2026-10-03T01:23:45.123Z','2026-10-03T01:24:15.123Z')`,
    `INSERT INTO ingest_context_calls (call_id,ticket_id,reservation_id,ordinal,request_bytes,response_bytes,reserved_ms,authorized_at,expires_at,state,terminal_at) VALUES ('call','ctx','res',1,100,81920,5000,'2026-10-03T01:23:45.123Z','2026-10-03T01:24:15.123Z','settled','2026-10-03T01:24:00.000Z')`,
    `INSERT INTO first_funding_claims (claim_id,owner_tenant_id,work_key,group_id,assignment_id,assignment_epoch,access_revision,rule_revision,owner_connection_id,chat_key,request_operation_id,reservation_id,resource_payload,worker_fence,created_at) VALUES ('${"8".repeat(64)}','owner','${"a".repeat(64)}','group','assignment',1,2,3,'connection','chat','operation','res','{"resource":"safe"}',1,'2026-10-03T01:23:45.123Z')`,
    `INSERT INTO group_work_attempts (attempt_id,owner_tenant_id,work_key,group_id,assignment_id,assignment_epoch,access_revision,rule_revision,funding_claim_id,target_key,cache_revision,source_cache_revision,source_revision,context_revision,memory_revision,model_revision,prompt_revision,reply_language,provider,input_digest,reserved_at,deadline_at,state,input_tokens,output_tokens,total_tokens,result_kind,settled_at) VALUES ('${"9".repeat(64)}','owner','${"a".repeat(64)}','group','assignment',1,2,3,'${"8".repeat(64)}','target',0,0,'source-v1','context-v1','memory-v1','gpt-6-luna','prompt-v1','en',NULL,'${"a".repeat(64)}','2026-10-03T01:23:45.123Z','2026-10-03T01:24:45.123Z','not_requested',NULL,NULL,NULL,'no_suggestion','2026-10-03T01:23:45.123Z')`,
    `INSERT INTO group_suggestion_receipts (receipt_id,attempt_id,disposition,publication_id,slot_generation,result_digest,created_at) VALUES ('${"b".repeat(64)}','${"9".repeat(64)}','no_suggestion',NULL,NULL,'${"a".repeat(64)}','2026-10-03T01:23:45.123Z')`,
    `INSERT INTO batch_terminal_acceptances (acceptance_id,owner_tenant_id,database_name,batch_id,candidate_id,candidate_digest,acceptance_digest,registration_id,source_link_id,owner_connection_id,local_connection_id,connection_generation,link_epoch,group_id,assignment_id,assignment_epoch,access_revision,rule_revision,source_cache_revision,reservation_id,resource_payload,worker_fence,terminal_payload,accepted_at) VALUES ('${"c".repeat(64)}','owner','owner-db','batch','${"d".repeat(64)}','${"e".repeat(64)}','${"f".repeat(64)}','registration','source-link','connection','${"1".repeat(48)}','${"2".repeat(48)}','${"3".repeat(48)}','group','assignment',1,2,3,0,'res','{"resource":"safe"}',1,'{"kind":"complete_for_job"}','2026-10-03T01:23:45.123Z')`,
  ];
  for (const statement of statements) await sql.raw(statement).execute(db);
}

test("016 preserves the populated reservation graph, saga rows, indexes, and FKs across reopen", async () => {
  const path = await databasePath();
  const db = await open(path);
  await migrate(db, through015);
  await seedPopulated015(db);
  const beforeRows = await rowSnapshot(db);
  const beforeFks = await foreignKeySnapshot(db);
  const beforeHistory = await history(db);
  await migrate(db, through016);
  const postSchema = await schemaSnapshot(db);
  expect(await rowSnapshot(db)).toEqual(beforeRows);
  expect(await foreignKeySnapshot(db)).toEqual(beforeFks);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  expect(
    (await history(db)).map((row: r<{ name: string }>) => row.name),
  ).toEqual([
    ...beforeHistory.map((row: r<{ name: string }>) => row.name),
    "016-ingest-reservation-history",
  ]);
  for (const name of [
    "ingest_reservations_live_tenant",
    "ingest_reservations_live_slot",
    "ingest_replacements_unfinished_reservation",
    "ingest_replacements_unfinished_slot",
    "ingest_replacements_identity",
  ])
    expect(
      postSchema.some((row: r<{ name: string }>) => row.name === name),
    ).toBe(true);
  await expect(
    sql
      .raw(
        `INSERT INTO ingest_reservations (id,tenant_id,slot_id,resource_payload,state,worker_fence,created_at,expires_at,activation_receipt) VALUES ('duplicate','owner','slot2','{"resource":"duplicate"}','active',2,'2026-10-03','2026-10-04','activation-2')`,
      )
      .execute(db),
  ).rejects.toThrow();
  await sql
    .raw(`UPDATE ingest_reservations SET state='retired' WHERE id='res'`)
    .execute(db);
  await sql
    .raw(
      `INSERT INTO ingest_reservations (id,tenant_id,slot_id,resource_payload,state,worker_fence,created_at,expires_at,activation_receipt) VALUES ('res2','owner','slot','{"resource":"new"}','active',2,'2026-10-03','2026-10-04','activation-2')`,
    )
    .execute(db);
  await sql
    .raw(`UPDATE ingest_reservations SET state='retired' WHERE id='res2'`)
    .execute(db);
  await sql
    .raw(
      `INSERT INTO ingest_reservations (id,tenant_id,slot_id,resource_payload,state,worker_fence,created_at,expires_at,activation_receipt) VALUES ('res3','owner','slot','{"resource":"newer"}','active',3,'2026-10-03','2026-10-04','activation-3')`,
    )
    .execute(db);
  expect(
    (
      await sql`SELECT id,state FROM ingest_reservations ORDER BY id`.execute(
        db,
      )
    ).rows,
  ).toEqual([
    { id: "res", state: "retired" },
    { id: "res2", state: "retired" },
    { id: "res3", state: "active" },
  ]);
  await expect(
    sql
      .raw(
        `INSERT INTO ingest_context_tickets (id,reservation_id,actor_id,operation_id,scope_payload,resource_payload,worker_fence,ticket_digest,issued_at,expires_at) VALUES ('bad-context','res3','actor','op','{}','{"resource":"other"}',3,'${"e".repeat(64)}','2026-10-03','2026-10-04')`,
      )
      .execute(db),
  ).rejects.toThrow();
  await sql
    .raw(
      `INSERT INTO ingest_replacements (id,reservation_id,slot_id,tenant_id,old_resource_payload,old_worker_fence,old_resource_generation,old_credential_digest,owner_database_name,owner_registry_digest,lifecycle_authority_id,candidate_operation_id,reason,phase,created_at,updated_at) VALUES ('replacement-a','res','slot','owner','{"resource":"safe"}',1,1,'${"a".repeat(64)}','owner-db','${"a".repeat(64)}','authority','candidate-a','completed','fencing','2026-10-03','2026-10-03')`,
    )
    .execute(db);
  await expect(
    sql
      .raw(
        `INSERT INTO ingest_replacements (id,reservation_id,slot_id,tenant_id,old_resource_payload,old_worker_fence,old_resource_generation,old_credential_digest,owner_database_name,owner_registry_digest,lifecycle_authority_id,candidate_operation_id,reason,phase,created_at,updated_at) VALUES ('replacement-b','res','slot','owner','{"resource":"safe"}',1,1,'${"a".repeat(64)}','owner-db','${"a".repeat(64)}','authority','candidate-b','completed','fencing','2026-10-03','2026-10-03')`,
      )
      .execute(db),
  ).rejects.toThrow();
  await expect(
    sql
      .raw(
        `INSERT INTO ingest_replacements (id,reservation_id,slot_id,tenant_id,old_resource_payload,old_worker_fence,old_resource_generation,old_credential_digest,owner_database_name,owner_registry_digest,lifecycle_authority_id,candidate_operation_id,reason,phase,created_at,updated_at) VALUES ('bad-phase','res','slot','owner','{"resource":"safe"}',1,1,'${"a".repeat(64)}','owner-db','${"a".repeat(64)}','authority','candidate-invalid','completed','unknown','2026-10-03','2026-10-03')`,
      )
      .execute(db),
  ).rejects.toThrow();
  await expect(
    sql`UPDATE ingest_replacements SET reservation_id='res3' WHERE id='replacement-a'`.execute(
      db,
    ),
  ).rejects.toThrow("Replacement identity is immutable");
  await sql
    .raw(
      "UPDATE ingest_replacements SET phase='complete',fenced_at='2026-10-03',tenant_terminal_at='2026-10-03',tenant_terminal_digest='" +
        "a".repeat(64) +
        "',destroy_dispatched_at='2026-10-03',destroy_verified_at='2026-10-03',old_destruction_receipt_id='destroyed',old_destruction_verification_digest='" +
        "a".repeat(64) +
        "',create_dispatched_at='2026-10-03',candidate_resource_payload='{\"resource\":\"candidate\"}',candidate_worker_origin='https://candidate.example',candidate_wss_path='/ingest',candidate_credential_digest='" +
        "f".repeat(64) +
        "',candidate_creation_receipt_id='created',candidate_clean_receipt_id='clean',candidate_verification_digest='" +
        "e".repeat(64) +
        "',candidate_verified_at='2026-10-03',completed_at='2026-10-03' WHERE id='replacement-a'",
    )
    .execute(db);
  const replacementColumns = (
    await sql<{ name: string }>`PRAGMA table_info(ingest_replacements)`.execute(
      db,
    )
  ).rows.map((row: r<{ name: string }>) => row.name);
  const selectedColumns = replacementColumns
    .map((name) =>
      name === "id"
        ? "'replacement-c'"
        : name === "candidate_operation_id"
          ? "'candidate-c'"
          : '"' + name + '"',
    )
    .join(",");
  await sql
    .raw(
      "INSERT INTO ingest_replacements SELECT " +
        selectedColumns +
        " FROM ingest_replacements WHERE id='replacement-a'",
    )
    .execute(db);
  expect(
    (
      await sql`SELECT id,phase FROM ingest_replacements ORDER BY id`.execute(
        db,
      )
    ).rows,
  ).toEqual([
    { id: "replacement-a", phase: "complete" },
    { id: "replacement-c", phase: "complete" },
  ]);
  const finalRows = await rowSnapshot(db);
  databases.pop();
  await db.destroy();
  const reopened = await open(path);
  expect(await schemaSnapshot(reopened)).toEqual(postSchema);
  expect(await foreignKeySnapshot(reopened)).toEqual(beforeFks);
  expect((await sql`PRAGMA foreign_key_check`.execute(reopened)).rows).toEqual(
    [],
  );
  expect(await rowSnapshot(reopened)).toEqual(finalRows);
  expect(
    (
      await sql`SELECT id,phase FROM ingest_replacements ORDER BY id`.execute(
        reopened,
      )
    ).rows,
  ).toEqual([
    { id: "replacement-a", phase: "complete" },
    { id: "replacement-c", phase: "complete" },
  ]);
});

test("016 refuses unexpected pre/post schemas without recording migration history", async () => {
  const pre = await open();
  await migrate(pre, through015);
  await seedPopulated015(pre);
  await sql`CREATE TABLE unexpected_pre_object (id TEXT PRIMARY KEY)`.execute(
    pre,
  );
  const preSchema = await schemaSnapshot(pre);
  const preHistory = await history(pre);
  await expect(
    controlIngestReservationHistoryMigration.up(pre),
  ).rejects.toThrow("Unrecognized ingest history pre-schema");
  expect(await schemaSnapshot(pre)).toEqual(preSchema);
  expect(await history(pre)).toEqual(preHistory);

  const post = await open();
  await migrate(post, through015);
  await seedPopulated015(post);
  await controlIngestReservationHistoryMigration.up(post);
  await sql`CREATE INDEX unexpected_post_index ON ingest_reservations(tenant_id)`.execute(
    post,
  );
  const malformed = await schemaSnapshot(post);
  await expect(
    controlIngestReservationHistoryMigration.up(post),
  ).rejects.toThrow("Unrecognized ingest history pre-schema");
  expect(await schemaSnapshot(post)).toEqual(malformed);
  expect(
    (await history(post)).map((row: r<{ name: string }>) => row.name),
  ).not.toContain("016-ingest-reservation-history");
});

test("016 rolls back the reached final production DDL failure through the Kysely executor", async () => {
  const path = await databasePath();
  const db = await open(path);
  await migrate(db, through015);
  await seedPopulated015(db);
  const beforeSchema = await schemaSnapshot(db);
  const beforeRows = await rowSnapshot(db);
  const beforeFks = await foreignKeySnapshot(db);
  const beforeHistory = await history(db);
  let reached = 0;
  const faulting: Migration = {
    async up(migrationDb: wr<Kysely<Record<string, unknown>>>) {
      await controlIngestReservationHistoryMigration.up(
        migrationDb.withPlugin(
          failAtReplacementIdentityTrigger(() => {
            reached += 1;
          }),
        ),
      );
    },
    async down(migrationDb: wr<Kysely<Record<string, unknown>>>) {
      await controlIngestReservationHistoryMigration.down?.(migrationDb);
    },
  };
  await expect(
    migrate(db, { ...through015, "016-ingest-reservation-history": faulting }),
  ).rejects.toThrow("injected before replacement identity trigger");
  expect(reached).toBe(1);
  expect(await schemaSnapshot(db)).toEqual(beforeSchema);
  expect(await rowSnapshot(db)).toEqual(beforeRows);
  expect(await foreignKeySnapshot(db)).toEqual(beforeFks);
  expect(await history(db)).toEqual(beforeHistory);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  databases.pop();
  await db.destroy();
  const reopened = await open(path);
  expect(await schemaSnapshot(reopened)).toEqual(beforeSchema);
  expect(await rowSnapshot(reopened)).toEqual(beforeRows);
  expect(await foreignKeySnapshot(reopened)).toEqual(beforeFks);
  expect(await history(reopened)).toEqual(beforeHistory);
});

test("Migrator recovers the actual 016 up commit with missing history after reopen", async () => {
  const path = await databasePath();
  const db = await open(path);
  await migrate(db, through015);
  await seedPopulated015(db);
  const rows = await rowSnapshot(db);
  const wrapped: Migration = {
    async up(migrationDb: wr<Kysely<Record<string, unknown>>>) {
      await controlIngestReservationHistoryMigration.up(migrationDb);
      throw new Error("cut after actual up commit");
    },
    async down(migrationDb: wr<Kysely<Record<string, unknown>>>) {
      await controlIngestReservationHistoryMigration.down?.(migrationDb);
    },
  };
  await expect(
    migrate(db, { ...through015, "016-ingest-reservation-history": wrapped }),
  ).rejects.toThrow("cut after actual up commit");
  expect(await rowSnapshot(db)).toEqual(rows);
  expect(
    (await history(db)).map((row: r<{ name: string }>) => row.name),
  ).not.toContain("016-ingest-reservation-history");
  const postSchema = await schemaSnapshot(db);
  databases.pop();
  await db.destroy();
  const reopened = await open(path);
  expect(await schemaSnapshot(reopened)).toEqual(postSchema);
  expect(await rowSnapshot(reopened)).toEqual(rows);
  await migrate(reopened, through016);
  expect(
    (await history(reopened)).map((row: r<{ name: string }>) => row.name),
  ).toContain("016-ingest-reservation-history");
  expect(await schemaSnapshot(reopened)).toEqual(postSchema);
});

test("Migrator recovers the actual 016 down commit with retained history after reopen", async () => {
  const path = await databasePath();
  const db = await open(path);
  await migrate(db, through016);
  const postSchema = await schemaSnapshot(db);
  const wrapped: Migration = {
    async up(migrationDb: wr<Kysely<Record<string, unknown>>>) {
      await controlIngestReservationHistoryMigration.up(migrationDb);
    },
    async down(migrationDb: wr<Kysely<Record<string, unknown>>>) {
      await controlIngestReservationHistoryMigration.down?.(migrationDb);
      throw new Error("cut after actual down commit");
    },
  };
  await expect(
    migrateDownWith(db, {
      ...through015,
      "016-ingest-reservation-history": wrapped,
    }),
  ).rejects.toThrow("cut after actual down commit");
  const preSchema = await schemaSnapshot(db);
  expect(preSchema).not.toEqual(postSchema);
  expect(
    (await history(db)).map((row: r<{ name: string }>) => row.name),
  ).toContain("016-ingest-reservation-history");
  databases.pop();
  await db.destroy();
  const reopened = await open(path);
  expect(await schemaSnapshot(reopened)).toEqual(preSchema);
  await migrateDown(reopened);
  expect(
    (await history(reopened)).map((row: r<{ name: string }>) => row.name),
  ).not.toContain("016-ingest-reservation-history");
  await migrate(reopened, through016);
  expect(await schemaSnapshot(reopened)).toEqual(postSchema);
});

async function migrateDownWith(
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

test("down refuses captured history and succeeds on an empty migration", async () => {
  const populated = await open();
  await migrate(populated, through015);
  await seedPopulated015(populated);
  await migrate(populated, through016);
  const populatedSchema = await schemaSnapshot(populated);
  const populatedRows = await rowSnapshot(populated);
  const populatedHistory = await history(populated);
  await expect(
    controlIngestReservationHistoryMigration.down?.(populated),
  ).rejects.toThrow("Cannot remove captured ingest history");
  expect(await schemaSnapshot(populated)).toEqual(populatedSchema);
  expect(await rowSnapshot(populated)).toEqual(populatedRows);
  expect(await history(populated)).toEqual(populatedHistory);

  const empty = await open();
  await migrate(empty, through016);
  await controlIngestReservationHistoryMigration.down?.(empty);
  expect((await sql`PRAGMA foreign_key_check`.execute(empty)).rows).toEqual([]);
  expect(
    (await history(empty)).map((row: r<{ name: string }>) => row.name),
  ).toContain("016-ingest-reservation-history");
  await migrateDown(empty);
  expect(
    (await history(empty)).map((row: r<{ name: string }>) => row.name),
  ).not.toContain("016-ingest-reservation-history");
});
