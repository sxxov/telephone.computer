import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { sql, type Kysely } from "kysely";

import {
  GROUP_ATTEMPT_SETTLEMENT_TRIGGER,
  OBSERVED_SAGA_TABLES,
  controlObservedWorkMigration,
} from "../../packages/storage/migrations/control/015-observed-work-saga.js";
import {
  OBSERVED_ATTEMPT_TRIGGERS,
  OBSERVED_WORK_TABLES,
  tenantObservedWorkMigration,
} from "../../packages/storage/migrations/tenant/013-observed-work-receipts.js";
import {
  OBSERVED_CONTEXT_PROOF_INDEXES,
  OBSERVED_CONTEXT_PROOF_TABLES,
  tenantObservedContextProofsMigration,
} from "../../packages/storage/migrations/tenant/014-observed-snapshot-context-proofs.js";
import {
  observedContextProofDigest,
  readObservedContextProof,
} from "../../packages/storage/src/observed-context-proof.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  migrateControl,
  migrateTenant,
} from "../../packages/storage/src/migrate.js";
import {
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import { hasCurrentTenantManifest } from "../../packages/control/src/tenants.js";

const databases: Array<Kysely<ControlSchema> | Kysely<TenantSchema>> = [];
const directories: string[] = [];
const at = "2026-10-03T00:00:00.000Z";
const digest = "a".repeat(64);
const sourceRefId = "b".repeat(64);
const secondSourceRefId = "7".repeat(64);
const proposalId = "c".repeat(64);
const secondProposalId = "6".repeat(64);
const claimId = "d".repeat(64);
const secondClaimId = "5".repeat(64);
const workKey = "e".repeat(64);
const attemptId = "f".repeat(64);
const exactAt = "2026-10-03T00:00:00.123456789Z";
const legacyProofPayload = JSON.stringify([
  "grant-a",
  "socket-a",
  "call-a",
  1,
  "a".repeat(64),
  "b".repeat(64),
]);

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

async function openTenant(): Promise<Kysely<TenantSchema>> {
  const db = await openTenantDatabase(
    `file:${join(await tempDir("telephone-observed-work-"), "tenant.db")}`,
  );
  databases.push(db);
  return db;
}

async function openControl(): Promise<Kysely<ControlSchema>> {
  const db = await openControlDatabase(
    `file:${join(await tempDir("telephone-observed-saga-"), "control.db")}`,
  );
  databases.push(db);
  return db;
}

async function seedReceivedMember(
  db: wr<Kysely<TenantSchema>>,
  memberCount = 1,
): Promise<void> {
  await sql`INSERT INTO ingest_fence_claims
    (reservation_id,tenant_id,database_name,resource_payload,generation,recorded_at)
    VALUES ('reservation-a','tenant-a','tenant-a-db','{"slot":"a"}',1,${at})`.execute(
    db,
  );
  await sql`INSERT INTO received_batches
    (batch_id,tenant_id,database_name,reservation_id,resource_payload,worker_fence,
     scope_payload,scope_id,window_id,window_after,window_through,window_identity_digest,
     subset_after,subset_through,encoder_version,body_sha256,body_bytes,observation_count,
     lease_id,lease_generation,recorded_at)
    VALUES ('batch-a','tenant-a','tenant-a-db','reservation-a','{"slot":"a"}',1,
      '{"scope":"a"}','1','2','0','2',${digest},'1','2',1,${digest},128,${memberCount},
      'lease-a',0,${at})`.execute(db);
  await sql`INSERT INTO received_batch_members
    (tenant_id,database_name,batch_id,member_index,sequence,kind,event_id,source_payload,
     observed_at,source_timestamp,original_message_at)
    VALUES ('tenant-a','tenant-a-db','batch-a',0,'1','message','event-a',
      '{"network":"whatsapp","messageId":"message-a"}',${at},${at},${at})`.execute(
    db,
  );
  if (memberCount === 2)
    await sql`INSERT INTO received_batch_members
      (tenant_id,database_name,batch_id,member_index,sequence,kind,event_id,source_payload,
       observed_at,source_timestamp,original_message_at)
      VALUES ('tenant-a','tenant-a-db','batch-a',1,'2','message','event-b',
        '{"network":"whatsapp","messageId":"message-b"}',${at},${at},${at})`.execute(
      db,
    );
}

async function seedAdmittedSnapshot(
  db: wr<Kysely<TenantSchema>>,
  admittedMemberIndex = 0,
  proofPayload = legacyProofPayload,
  memberCount = 2,
): Promise<void> {
  const selectedProposalId =
    admittedMemberIndex === 0 ? proposalId : secondProposalId;
  const selectedClaimId = admittedMemberIndex === 0 ? claimId : secondClaimId;
  const selectedSourceRefId =
    admittedMemberIndex === 0 ? sourceRefId : secondSourceRefId;
  const selectedMessageKey =
    admittedMemberIndex === 0 ? "message-key-a" : "message-key-b";
  const selectedSemanticDigest =
    admittedMemberIndex === 0 ? digest : "8".repeat(64);
  await seedReceivedMember(db, memberCount);
  await sql`INSERT INTO source_admission_proposals
    (operation_id,tenant_id,database_name,batch_id,member_index,reservation_id,
     resource_payload,worker_fence,owner_connection_id,claim_id,key_payload,semantic_digest,
     operation_payload,original_message_at_exact,expected_parent_generation,source_ref_id,observed_at)
    VALUES (${proposalId},'tenant-a','tenant-a-db','batch-a',0,'reservation-a',
      '{"slot":"a"}',1,'owner-connection-a',${claimId},'[1,"key"]',${digest},
      '{"operation":"frozen"}',${exactAt},0,${sourceRefId},${at})`.execute(db);
  await sql`INSERT INTO source_refs
    (id,message_key,connection_id,network,account_id,realm_id,conversation_id,message_id,
     revision_id,observed_at,parent_key,part_present,part_id,status)
    VALUES (${sourceRefId},'message-key-a','owner-connection-a','whatsapp','account-a',
      NULL,'chat-a','message-a',NULL,${at},'parent-a',0,NULL,'present')`.execute(
    db,
  );
  await sql`INSERT INTO source_change_intents
    (id,parent_key,kind,operation_payload,result_ref_id,parent_generation,invalidated_memories,
     created_at,processed_at,original_message_at_exact)
    VALUES (${proposalId},'parent-a','upsert','{"operation":"frozen"}',${sourceRefId},
      1,0,${at},NULL,${exactAt})`.execute(db);
  await sql`INSERT INTO source_revision_claims
    (claim_id,tenant_id,database_name,key_payload,semantic_digest,winning_operation_id,
     source_ref_id,parent_generation)
    VALUES (${claimId},'tenant-a','tenant-a-db','[1,"key"]',${digest},${proposalId},
      ${sourceRefId},1)`.execute(db);
  await sql`INSERT INTO source_admission_observations
    (tenant_id,database_name,batch_id,member_index,operation_id,claim_id,
     winning_operation_id,replay_operation_id)
    VALUES ('tenant-a','tenant-a-db','batch-a',0,${proposalId},${claimId},${proposalId},NULL)`.execute(
    db,
  );
  if (memberCount === 2) {
    await sql`INSERT INTO source_admission_proposals
      (operation_id,tenant_id,database_name,batch_id,member_index,reservation_id,
       resource_payload,worker_fence,owner_connection_id,claim_id,key_payload,semantic_digest,
       operation_payload,original_message_at_exact,expected_parent_generation,source_ref_id,observed_at)
      VALUES (${secondProposalId},'tenant-a','tenant-a-db','batch-a',1,'reservation-a',
        '{"slot":"a"}',1,'owner-connection-a',${secondClaimId},'[2,"key"]',${"8".repeat(64)},
        '{"operation":"frozen-b"}',${exactAt},0,${secondSourceRefId},${at})`.execute(
      db,
    );
    await sql`INSERT INTO source_refs
    (id,message_key,connection_id,network,account_id,realm_id,conversation_id,message_id,
     revision_id,observed_at,parent_key,part_present,part_id,status)
    VALUES (${secondSourceRefId},'message-key-b','owner-connection-a','whatsapp','account-a',
      NULL,'chat-a','message-b',NULL,${at},'parent-b',0,NULL,'present')`.execute(
      db,
    );
    await sql`INSERT INTO source_change_intents
    (id,parent_key,kind,operation_payload,result_ref_id,parent_generation,invalidated_memories,
     created_at,processed_at,original_message_at_exact)
    VALUES (${secondProposalId},'parent-b','upsert','{"operation":"frozen-b"}',
      ${secondSourceRefId},1,0,${at},NULL,${exactAt})`.execute(db);
    await sql`INSERT INTO source_revision_claims
    (claim_id,tenant_id,database_name,key_payload,semantic_digest,winning_operation_id,
     source_ref_id,parent_generation)
    VALUES (${secondClaimId},'tenant-a','tenant-a-db','[2,"key"]',${"8".repeat(64)},
      ${secondProposalId},${secondSourceRefId},1)`.execute(db);
    await sql`INSERT INTO source_admission_observations
    (tenant_id,database_name,batch_id,member_index,operation_id,claim_id,
     winning_operation_id,replay_operation_id)
    VALUES ('tenant-a','tenant-a-db','batch-a',1,${secondProposalId},${secondClaimId},
      ${secondProposalId},NULL)`.execute(db);
  }
  await sql`INSERT INTO observed_snapshots
    (snapshot_id,tenant_id,database_name,owner_connection_id,link_epoch,chat_key,source_day,
     scope_id,window_id,window_identity_digest,batch_id,body_sha256,member_count,member_digest,
     source_head_digest,context_proof_payload,created_at)
    VALUES (${"1".repeat(64)},'tenant-a','tenant-a-db','owner-connection-a',${"2".repeat(48)},
      'chat-a','2026-10-03','1','2',${digest},'batch-a',${digest},${memberCount},${digest},${digest},
      ${proofPayload},${at})`.execute(db);
  await sql`INSERT INTO observed_snapshot_members
    (snapshot_id,ordinal,tenant_id,database_name,batch_id,member_index,item_disposition)
    VALUES (${"1".repeat(64)},0,'tenant-a','tenant-a-db','batch-a',0,
      ${admittedMemberIndex === 0 ? "admitted" : "unsupported"})`.execute(db);
  if (memberCount === 2)
    await sql`INSERT INTO observed_snapshot_members
      (snapshot_id,ordinal,tenant_id,database_name,batch_id,member_index,item_disposition)
      VALUES (${"1".repeat(64)},1,'tenant-a','tenant-a-db','batch-a',1,
        ${admittedMemberIndex === 1 ? "admitted" : "unsupported"})`.execute(db);
  await sql`INSERT INTO observed_snapshot_admitted_sources
    (snapshot_id,ordinal,item_disposition,tenant_id,database_name,batch_id,member_index,
     operation_id,claim_id,winning_operation_id,source_ref_id,message_key,semantic_digest,
     parent_generation,original_message_at_exact)
    VALUES (${"1".repeat(64)},${admittedMemberIndex},'admitted','tenant-a','tenant-a-db','batch-a',
      ${admittedMemberIndex},${selectedProposalId},${selectedClaimId},${selectedProposalId},
      ${selectedSourceRefId},${selectedMessageKey},${selectedSemanticDigest},1,${exactAt})`.execute(
    db,
  );
  await sql`INSERT INTO extraction_work_seals
    (work_key,base_key,tenant_id,database_name,owner_connection_id,chat_key,source_start_at,
     source_end_at,time_zone,source_set_digest,context_material_digest,prior_head_digest,
     model_revision,prompt_revision,extraction_version,created_at)
    VALUES (${workKey},${"9".repeat(64)},'tenant-a','tenant-a-db','owner-connection-a',
      'chat-a','2026-10-03T00:00:00.000Z','2026-10-04T00:00:00.000Z','UTC',
      ${digest},${digest},${digest},'gpt-6-luna','prompt-v1','extract-v1',${at})`.execute(
    db,
  );
  await sql`INSERT INTO extraction_work_sources
    (work_key,ordinal,source_ref_id,message_key,parent_generation,revision_id,
     normalized_content_digest,role)
    VALUES (${workKey},0,${selectedSourceRefId},${selectedMessageKey},1,NULL,
      ${selectedSemanticDigest},'source')`.execute(db);
  await sql`INSERT INTO snapshot_work_uses
    (tenant_id,database_name,batch_id,member_index,snapshot_id,snapshot_ordinal,work_key)
    VALUES ('tenant-a','tenant-a-db','batch-a',${admittedMemberIndex},
      ${"1".repeat(64)},${admittedMemberIndex},${workKey})`.execute(db);
  if (memberCount === 1)
    await sql`INSERT INTO batch_terminals
      (candidate_id,tenant_id,database_name,batch_id,snapshot_id,candidate_digest,
       member_digest,member_count,created_at)
      VALUES (${"c".repeat(64)},'tenant-a','tenant-a-db','batch-a',${"1".repeat(64)},
        ${digest},${digest},1,${at})`.execute(db);
}

test("tenant 013 installs the exported physical schema, dispositions and composite parents", async () => {
  const db = await openTenant();
  await migrateTenant(db);
  await migrateTenant(db);

  const tableNames = Object.keys(OBSERVED_WORK_TABLES);
  for (const table of tableNames) {
    const actual = await sql<{ sql: string }>`SELECT sql FROM sqlite_master
      WHERE type='table' AND name=${table}`.execute(db);
    expect(actual.rows).toHaveLength(1);
    expect(actual.rows[0]?.sql.replace(/\s+/gu, " ").trim()).toBe(
      OBSERVED_WORK_TABLES[table as keyof typeof OBSERVED_WORK_TABLES]
        .replace(/\s+/gu, " ")
        .trim(),
    );
    expect(
      (
        await sql<{
          pk: number;
        }>`PRAGMA table_info(${sql.table(table)})`.execute(db)
      ).rows.some((column: r<{ pk: number }>) => column.pk > 0),
    ).toBe(true);
  }
  for (const table of Object.keys(OBSERVED_ATTEMPT_TRIGGERS)) {
    const trigger = await sql<{ sql: string }>`SELECT sql FROM sqlite_master
      WHERE type='trigger' AND name=${`${table}_settlement`}`.execute(db);
    expect(trigger.rows[0]?.sql.replace(/\s+/gu, " ").trim()).toBe(
      OBSERVED_ATTEMPT_TRIGGERS[table as keyof typeof OBSERVED_ATTEMPT_TRIGGERS]
        .replace(/\s+/gu, " ")
        .trim(),
    );
  }
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  const migrationNames = (
    await sql<{
      name: string;
    }>`SELECT name FROM kysely_migration ORDER BY name`.execute(db)
  ).rows.map((row: r<{ name: string }>) => row.name);
  expect(migrationNames).toContain("013-observed-work-receipts");
  expect(migrationNames.at(-1)).toBe("016-admitted-upload-continuations");

  await seedReceivedMember(db);
  const snapshotId = "3".repeat(64);
  await sql`INSERT INTO observed_snapshots
    (snapshot_id,tenant_id,database_name,owner_connection_id,link_epoch,chat_key,source_day,
     scope_id,window_id,window_identity_digest,batch_id,body_sha256,member_count,member_digest,
     source_head_digest,context_proof_payload,created_at)
    VALUES (${snapshotId},'tenant-a','tenant-a-db','owner-connection-a',${"4".repeat(48)},
      'chat-a','2026-10-03','1','2',${digest},'batch-a',${digest},1,${digest},${digest},
      '{"grantId":"grant-a","socketId":"socket-a","callId":"call-a","ordinal":1,"requestDigest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","resultDigest":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}',${at})`.execute(
    db,
  );
  await sql`INSERT INTO observed_snapshot_members
    (snapshot_id,ordinal,tenant_id,database_name,batch_id,member_index,item_disposition)
    VALUES (${snapshotId},0,'tenant-a','tenant-a-db','batch-a',0,'unsupported')`.execute(
    db,
  );
  await expect(
    sql`INSERT INTO observed_snapshot_members
      (snapshot_id,ordinal,tenant_id,database_name,batch_id,member_index,item_disposition)
      VALUES (${snapshotId},1,'tenant-a','tenant-a-db','missing-batch',0,'unavailable')`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO observed_snapshot_admitted_sources
      (snapshot_id,ordinal,item_disposition,tenant_id,database_name,batch_id,member_index,
       operation_id,claim_id,winning_operation_id,source_ref_id,message_key,semantic_digest,
       parent_generation,original_message_at_exact)
      VALUES (${snapshotId},0,'admitted','tenant-a','tenant-a-db','batch-a',0,
        ${proposalId},${claimId},${proposalId},${sourceRefId},'message-key-a',${digest},1,${exactAt})`.execute(
      db,
    ),
  ).rejects.toThrow();
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
});

test("tenant 014 installs exact proof schema and backfills only the genuine singleton anchor", async () => {
  const db = await openTenant();
  await migrateTenant(db);

  const table = OBSERVED_CONTEXT_PROOF_TABLES.observed_snapshot_context_proofs;
  const tableRow = await sql<{ sql: string }>`SELECT sql FROM sqlite_master
    WHERE type='table' AND name='observed_snapshot_context_proofs'`.execute(db);
  expect(tableRow.rows[0]?.sql.replace(/\s+/gu, " ").trim()).toBe(
    table.replace(/\s+/gu, " ").trim(),
  );
  const trigger = await sql<{ sql: string }>`SELECT sql FROM sqlite_master
    WHERE type='trigger' AND name='observed_snapshot_context_proofs_immutable'`.execute(
    db,
  );
  expect(trigger.rows[0]?.sql.replace(/\s+/gu, " ").trim()).toBe(
    'CREATE TRIGGER "observed_snapshot_context_proofs_immutable" BEFORE UPDATE ON "observed_snapshot_context_proofs" BEGIN SELECT RAISE(ABORT,\'Observed work history is immutable\'); END',
  );
  for (const index of OBSERVED_CONTEXT_PROOF_INDEXES) {
    const actual = await sql<{ sql: string }>`SELECT sql FROM sqlite_master
      WHERE type='index' AND name=${index.name}`.execute(db);
    expect(actual.rows[0]?.sql.replace(/\s+/gu, " ").trim()).toBe(
      index.definition.replace(/\s+/gu, " ").trim(),
    );
    expect(
      (
        await sql<{
          name: string;
        }>`PRAGMA index_info(${sql.id(index.name)})`.execute(db)
      ).rows.map((row: r<{ name: string }>) => row.name),
    ).toEqual(index.columns);
  }
  const childForeignKey = await sql<{
    table: string;
    from: string;
    to: string;
  }>`PRAGMA foreign_key_list(observed_snapshot_context_proofs)`.execute(db);
  expect(
    childForeignKey.rows.map(
      (row: r<{ from: string; to: string; table: string }>) => [
        row.from,
        row.table,
        row.to,
      ],
    ),
  ).toEqual([
    ["snapshot_id", "snapshot_work_uses", "snapshot_id"],
    ["snapshot_ordinal", "snapshot_work_uses", "snapshot_ordinal"],
    ["tenant_id", "snapshot_work_uses", "tenant_id"],
    ["database_name", "snapshot_work_uses", "database_name"],
    ["batch_id", "snapshot_work_uses", "batch_id"],
    ["member_index", "snapshot_work_uses", "member_index"],
    ["work_key", "snapshot_work_uses", "work_key"],
  ]);

  const down = tenantObservedContextProofsMigration.down;
  if (down === undefined)
    throw new Error("Tenant014 must provide its verified down");
  await down(db);
  await seedAdmittedSnapshot(db);
  const before = await sql`SELECT snapshot_id,context_proof_payload,created_at
    FROM observed_snapshots`.execute(db);
  const oldUse = await sql`SELECT * FROM snapshot_work_uses`.execute(db);
  await tenantObservedContextProofsMigration.up(db);

  const proof = readObservedContextProof(legacyProofPayload);
  if (proof === null) throw new Error("Test proof fixture must be canonical");
  expect(
    (
      await sql`SELECT tenant_id,database_name,batch_id,member_index,snapshot_id,
        snapshot_ordinal,work_key,proof_payload,proof_digest,created_at
      FROM observed_snapshot_context_proofs`.execute(db)
    ).rows,
  ).toEqual([
    {
      tenant_id: "tenant-a",
      database_name: "tenant-a-db",
      batch_id: "batch-a",
      member_index: 0,
      snapshot_id: "1".repeat(64),
      snapshot_ordinal: 0,
      work_key: workKey,
      proof_payload: legacyProofPayload,
      proof_digest: observedContextProofDigest(
        {
          tenantId: "tenant-a",
          databaseName: "tenant-a-db",
          batchId: "batch-a",
          snapshotId: "1".repeat(64),
        },
        0,
        workKey,
        proof,
      ),
      created_at: at,
    },
  ]);
  expect(
    (
      await sql`SELECT snapshot_id,context_proof_payload,created_at
    FROM observed_snapshots`.execute(db)
    ).rows,
  ).toEqual(before.rows);
  expect(
    (await sql`SELECT * FROM snapshot_work_uses`.execute(db)).rows,
  ).toEqual(oldUse.rows);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  await expect(
    sql`INSERT INTO observed_snapshot_context_proofs
      (tenant_id,database_name,batch_id,member_index,snapshot_id,snapshot_ordinal,
       work_key,proof_payload,proof_digest,created_at)
      VALUES ('tenant-a','tenant-a-db','batch-a',1,${"1".repeat(64)},1,
        ${workKey},${legacyProofPayload},${digest},${at})`.execute(db),
  ).rejects.toThrow();
  await sql`INSERT INTO batch_terminals
    (candidate_id,tenant_id,database_name,batch_id,snapshot_id,candidate_digest,
     member_digest,member_count,created_at)
    VALUES (${"c".repeat(64)},'tenant-a','tenant-a-db','batch-a',${"1".repeat(64)},
      ${digest},${digest},2,${at})`.execute(db);
  await expect(down(db)).rejects.toThrow(
    "Cannot remove unique observed context history",
  );
  expect(
    (
      await sql`SELECT count(*) AS count FROM observed_snapshot_context_proofs`.execute(
        db,
      )
    ).rows,
  ).toEqual([{ count: 1 }]);
});

test("tenant014 malformed legacy proof failure rolls back its indexes, table, trigger and rows", async () => {
  const db = await openTenant();
  await migrateTenant(db);
  const down = tenantObservedContextProofsMigration.down;
  if (down === undefined)
    throw new Error("Tenant014 must provide its verified down");
  await down(db);
  await seedAdmittedSnapshot(db, 0, '{"not":"canonical"}');

  await expect(tenantObservedContextProofsMigration.up(db)).rejects.toThrow(
    "Observed context backfill requires one exact canonical anchor",
  );
  const migrationObjects = await sql<{
    name: string;
  }>`SELECT name FROM sqlite_master
    WHERE name IN ('observed_snapshot_context_proofs','observed_snapshot_context_proofs_immutable',
      'observed_snapshots_batch','snapshot_work_uses_context_parent') ORDER BY name`.execute(
    db,
  );
  expect(migrationObjects.rows).toEqual([]);
  expect(
    (await sql`SELECT count(*) AS count FROM snapshot_work_uses`.execute(db))
      .rows,
  ).toEqual([{ count: 1 }]);
});

test("tenant014 duplicate legacy roots fail without leaving any new schema object", async () => {
  const db = await openTenant();
  await migrateTenant(db);
  const down = tenantObservedContextProofsMigration.down;
  if (down === undefined)
    throw new Error("Tenant014 must provide its verified down");
  await down(db);
  await seedAdmittedSnapshot(db);
  await sql`INSERT INTO observed_snapshots
    (snapshot_id,tenant_id,database_name,owner_connection_id,link_epoch,chat_key,source_day,
     scope_id,window_id,window_identity_digest,batch_id,body_sha256,member_count,member_digest,
     source_head_digest,context_proof_payload,created_at)
    SELECT ${"6".repeat(64)},tenant_id,database_name,owner_connection_id,link_epoch,chat_key,
      source_day,scope_id,window_id,window_identity_digest,batch_id,body_sha256,member_count,
      member_digest,source_head_digest,context_proof_payload,created_at
    FROM observed_snapshots WHERE snapshot_id=${"1".repeat(64)}`.execute(db);

  await expect(tenantObservedContextProofsMigration.up(db)).rejects.toThrow(
    "Observed context backfill requires unambiguous legacy history",
  );
  const objects = await sql<{ name: string }>`SELECT name FROM sqlite_master
    WHERE name IN ('observed_snapshot_context_proofs','observed_snapshot_context_proofs_immutable',
      'observed_snapshots_batch','snapshot_work_uses_context_parent') ORDER BY name`.execute(
    db,
  );
  expect(objects.rows).toEqual([]);
  expect(
    (await sql`SELECT count(*) AS count FROM observed_snapshots`.execute(db))
      .rows,
  ).toEqual([{ count: 2 }]);
});

test("tenant014 orphaned legacy roots fail their preflight integrity check", async () => {
  const db = await openTenant();
  await migrateTenant(db);
  const down = tenantObservedContextProofsMigration.down;
  if (down === undefined)
    throw new Error("Tenant014 must provide its verified down");
  await down(db);
  await seedAdmittedSnapshot(db);
  await sql`PRAGMA foreign_keys=OFF`.execute(db);
  await sql`INSERT INTO observed_snapshots
    (snapshot_id,tenant_id,database_name,owner_connection_id,link_epoch,chat_key,source_day,
     scope_id,window_id,window_identity_digest,batch_id,body_sha256,member_count,member_digest,
     source_head_digest,context_proof_payload,created_at)
    SELECT ${"7".repeat(64)},tenant_id,database_name,owner_connection_id,link_epoch,chat_key,
      source_day,scope_id,window_id,window_identity_digest,'orphan-batch',body_sha256,
      member_count,member_digest,source_head_digest,context_proof_payload,created_at
    FROM observed_snapshots WHERE snapshot_id=${"1".repeat(64)}`.execute(db);
  await sql`PRAGMA foreign_keys=ON`.execute(db);

  await expect(tenantObservedContextProofsMigration.up(db)).rejects.toThrow(
    "Observed context backfill requires unambiguous legacy history",
  );
  const objects = await sql<{ name: string }>`SELECT name FROM sqlite_master
    WHERE name IN ('observed_snapshot_context_proofs','observed_snapshot_context_proofs_immutable',
      'observed_snapshots_batch','snapshot_work_uses_context_parent') ORDER BY name`.execute(
    db,
  );
  expect(objects.rows).toEqual([]);
});

test("tenant014 backfills the lowest admitted member even when its physical index is one", async () => {
  const db = await openTenant();
  await migrateTenant(db);
  const down = tenantObservedContextProofsMigration.down;
  if (down === undefined)
    throw new Error("Tenant014 must provide its verified down");
  await down(db);
  await seedAdmittedSnapshot(db, 1);

  await tenantObservedContextProofsMigration.up(db);
  expect(
    (
      await sql<{
        member_index: number;
        proof_payload: string;
      }>`SELECT member_index,proof_payload
      FROM observed_snapshot_context_proofs`.execute(db)
    ).rows,
  ).toEqual([{ member_index: 1, proof_payload: legacyProofPayload }]);
});

test("tenant014 preserves singleton terminal identity and bytes during backfill", async () => {
  const db = await openTenant();
  await migrateTenant(db);
  const down = tenantObservedContextProofsMigration.down;
  if (down === undefined)
    throw new Error("Tenant014 must provide its verified down");
  await down(db);
  await seedAdmittedSnapshot(db, 0, legacyProofPayload, 1);
  const snapshotBefore = await sql`SELECT * FROM observed_snapshots`.execute(
    db,
  );
  const useBefore = await sql`SELECT * FROM snapshot_work_uses`.execute(db);
  const terminalBefore = await sql`SELECT * FROM batch_terminals`.execute(db);

  await tenantObservedContextProofsMigration.up(db);

  expect(
    (await sql`SELECT * FROM observed_snapshots`.execute(db)).rows,
  ).toEqual(snapshotBefore.rows);
  expect(
    (await sql`SELECT * FROM snapshot_work_uses`.execute(db)).rows,
  ).toEqual(useBefore.rows);
  expect((await sql`SELECT * FROM batch_terminals`.execute(db)).rows).toEqual(
    terminalBefore.rows,
  );
});

test("tenant source seals use exact source identity and each provider attempt settles once", async () => {
  const db = await openTenant();
  await migrateTenant(db);
  await seedAdmittedSnapshot(db);

  await expect(
    sql`UPDATE observed_snapshots SET body_sha256=${"3".repeat(64)}
      WHERE snapshot_id=${"1".repeat(64)}`.execute(db),
  ).rejects.toThrow("Observed work history is immutable");
  await expect(
    sql`INSERT INTO observed_snapshot_admitted_sources
      (snapshot_id,ordinal,item_disposition,tenant_id,database_name,batch_id,member_index,
       operation_id,claim_id,winning_operation_id,source_ref_id,message_key,semantic_digest,
       parent_generation,original_message_at_exact)
      VALUES (${"1".repeat(64)},1,'admitted','tenant-a','tenant-a-db','batch-a',0,
        ${proposalId},${claimId},${proposalId},${sourceRefId},'message-key-a',${digest},1,${exactAt})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO observed_snapshot_admitted_sources
      (snapshot_id,ordinal,item_disposition,tenant_id,database_name,batch_id,member_index,
       operation_id,claim_id,winning_operation_id,source_ref_id,message_key,semantic_digest,
       parent_generation,original_message_at_exact)
      VALUES (${"1".repeat(64)},1,'admitted','tenant-a','tenant-a-db','batch-a',1,
        ${secondProposalId},${claimId},${proposalId},${sourceRefId},'message-key-a',${digest},1,${exactAt})`.execute(
      db,
    ),
  ).rejects.toThrow();

  await expect(
    sql`INSERT INTO observed_snapshot_admitted_sources
      (snapshot_id,ordinal,item_disposition,tenant_id,database_name,batch_id,member_index,
       operation_id,claim_id,winning_operation_id,source_ref_id,message_key,semantic_digest,
       parent_generation,original_message_at_exact)
      VALUES (${"1".repeat(64)},1,'admitted','tenant-a','tenant-a-db','batch-a',0,
        ${proposalId},${claimId},${proposalId},${sourceRefId},'message-key-a',${digest},1,${exactAt})`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO observed_snapshot_admitted_sources
      (snapshot_id,ordinal,item_disposition,tenant_id,database_name,batch_id,member_index,
       operation_id,claim_id,winning_operation_id,source_ref_id,message_key,semantic_digest,
       parent_generation,original_message_at_exact)
      VALUES (${"1".repeat(64)},1,'admitted','tenant-a','tenant-a-db','batch-a',1,
        ${secondProposalId},${claimId},${proposalId},${sourceRefId},'message-key-a',${digest},1,${exactAt})`.execute(
      db,
    ),
  ).rejects.toThrow();

  await expect(
    sql`INSERT INTO extraction_work_sources
      (work_key,ordinal,source_ref_id,message_key,parent_generation,revision_id,
       normalized_content_digest,role)
      VALUES (${workKey},1,${sourceRefId},'wrong-message-key',1,NULL,${digest},'source')`.execute(
      db,
    ),
  ).rejects.toThrow();
  await sql`INSERT INTO extraction_attempts
    (attempt_id,work_key,attempt_ordinal,funding_claim_id,provider,model_revision,
     prompt_revision,input_digest,reserved_at,deadline_at,state,input_tokens,output_tokens,
     total_tokens,result_kind,settled_at)
    VALUES (${attemptId},${workKey},1,${"5".repeat(64)},'openai','gpt-6-luna','prompt-v1',
      ${digest},${at},'2026-10-03T00:01:00.000Z','reserved',NULL,NULL,NULL,NULL,NULL)`.execute(
    db,
  );
  await expect(
    sql`INSERT INTO extraction_attempts
      (attempt_id,work_key,attempt_ordinal,funding_claim_id,provider,model_revision,
       prompt_revision,input_digest,reserved_at,deadline_at,state,input_tokens,output_tokens,
       total_tokens,result_kind,settled_at)
      VALUES (${"6".repeat(64)},${workKey},1,${"5".repeat(64)},'openai','gpt-6-luna',
        'prompt-v1',${digest},${at},'2026-10-03T00:01:00.000Z','reserved',NULL,NULL,NULL,NULL,NULL)`.execute(
      db,
    ),
  ).rejects.toThrow();
  await sql`UPDATE extraction_attempts SET state='known',input_tokens=1,output_tokens=2,
    total_tokens=3,result_kind='memory',settled_at='2026-10-03T00:00:30.000Z'
    WHERE attempt_id=${attemptId}`.execute(db);
  await expect(
    sql`UPDATE extraction_attempts SET state='unknown',input_tokens=NULL,output_tokens=NULL,
      total_tokens=NULL,result_kind='unknown',settled_at='2026-10-03T00:00:31.000Z'
      WHERE attempt_id=${attemptId}`.execute(db),
  ).rejects.toThrow("Observed attempt permits one exact settlement");
  await expect(
    sql`UPDATE extraction_attempts SET input_digest=${"7".repeat(64)}
      WHERE attempt_id=${attemptId}`.execute(db),
  ).rejects.toThrow("Observed attempt permits one exact settlement");
  expect(
    (await sql`SELECT state,total_tokens FROM extraction_attempts`.execute(db))
      .rows,
  ).toEqual([{ state: "known", total_tokens: 3 }]);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  const tenantDown = tenantObservedWorkMigration.down;
  if (tenantDown === undefined)
    throw new Error("Tenant observed-work migration must support down checks");
  await expect(tenantDown(db)).rejects.toThrow(
    "Cannot remove observed work history",
  );
  expect(
    (await sql`SELECT attempt_id FROM extraction_attempts`.execute(db)).rows,
  ).toEqual([{ attempt_id: attemptId }]);
});

test("control 015 allows another group to reuse first-funded extraction and settles its suggestion once", async () => {
  const db = await openControl();
  await migrateControl(db);
  await migrateControl(db);

  for (const table of Object.keys(OBSERVED_SAGA_TABLES)) {
    const actual = await sql<{ sql: string }>`SELECT sql FROM sqlite_master
      WHERE type='table' AND name=${table}`.execute(db);
    expect(actual.rows).toHaveLength(1);
    expect(actual.rows[0]?.sql.replace(/\s+/gu, " ").trim()).toBe(
      OBSERVED_SAGA_TABLES[table as keyof typeof OBSERVED_SAGA_TABLES]
        .replace(/\s+/gu, " ")
        .trim(),
    );
  }
  const trigger = await sql<{ sql: string }>`SELECT sql FROM sqlite_master
    WHERE type='trigger' AND name='group_work_attempts_settlement'`.execute(db);
  expect(trigger.rows[0]?.sql.replace(/\s+/gu, " ").trim()).toBe(
    GROUP_ATTEMPT_SETTLEMENT_TRIGGER.replace(/\s+/gu, " ").trim(),
  );
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);

  const values = {
    claim: "8".repeat(64),
    attempt: "9".repeat(64),
    owner: "owner-a",
    work: "a".repeat(64),
    group1: "group-first",
    group2: "group-second",
  };
  await sql`INSERT INTO first_funding_claims
    (claim_id,owner_tenant_id,work_key,group_id,assignment_id,assignment_epoch,
     access_revision,rule_revision,owner_connection_id,chat_key,request_operation_id,
     reservation_id,resource_payload,worker_fence,created_at)
    VALUES (${values.claim},${values.owner},${values.work},${values.group1},'assignment-a',1,
      2,3,'connection-a','chat-a','operation-a','reservation-a','{"slot":"a"}',1,${at})`.execute(
    db,
  );
  for (const [attemptIdValue, groupId] of [
    [values.attempt, values.group1],
    ["b".repeat(64), values.group2],
  ] as const) {
    await sql`INSERT INTO group_work_attempts
      (attempt_id,owner_tenant_id,work_key,group_id,assignment_id,assignment_epoch,
       access_revision,rule_revision,funding_claim_id,target_key,cache_revision,
       source_cache_revision,source_revision,context_revision,memory_revision,model_revision,
       prompt_revision,reply_language,provider,input_digest,reserved_at,deadline_at,state,
       input_tokens,output_tokens,total_tokens,result_kind,settled_at)
      VALUES (${attemptIdValue},${values.owner},${values.work},${groupId},
        ${`assignment-${groupId}`},1,2,3,${values.claim},'target-a',0,0,'source-v1',
        'context-v1','memory-v1','gpt-6-luna','prompt-v1','en','openai',${digest},${at},
        '2026-10-03T00:01:00.000Z','reserved',NULL,NULL,NULL,NULL,NULL)`.execute(
      db,
    );
  }
  await sql`INSERT INTO group_work_attempts
    (attempt_id,owner_tenant_id,work_key,group_id,assignment_id,assignment_epoch,
     access_revision,rule_revision,funding_claim_id,target_key,cache_revision,
     source_cache_revision,source_revision,context_revision,memory_revision,model_revision,
     prompt_revision,reply_language,provider,input_digest,reserved_at,deadline_at,state,
     input_tokens,output_tokens,total_tokens,result_kind,settled_at)
    VALUES (${"c".repeat(64)},${values.owner},${values.work},'group-third','assignment-third',
      1,2,3,${values.claim},'target-a',0,0,'source-v1','context-v1','memory-v1',
      'gpt-6-luna','prompt-v1','en',NULL,${digest},${at},'2026-10-03T00:01:00.000Z',
      'not_requested',NULL,NULL,NULL,'no_suggestion',${at})`.execute(db);
  await sql`INSERT INTO group_suggestion_receipts
    (receipt_id,attempt_id,disposition,publication_id,slot_generation,result_digest,created_at)
    VALUES (${"d".repeat(64)},${"c".repeat(64)},'no_suggestion',NULL,NULL,${digest},${at})`.execute(
    db,
  );
  await expect(
    sql`UPDATE group_suggestion_receipts SET result_digest=${"e".repeat(64)}
      WHERE receipt_id=${"d".repeat(64)}`.execute(db),
  ).rejects.toThrow("Observed saga history is immutable");
  expect(
    (
      await sql`SELECT provider,state,input_tokens,output_tokens,total_tokens,result_kind
        FROM group_work_attempts WHERE attempt_id=${"c".repeat(64)}`.execute(db)
    ).rows,
  ).toEqual([
    {
      provider: null,
      state: "not_requested",
      input_tokens: null,
      output_tokens: null,
      total_tokens: null,
      result_kind: "no_suggestion",
    },
  ]);
  await sql`UPDATE group_work_attempts SET state='known',input_tokens=10,output_tokens=5,
    total_tokens=15,result_kind='no_suggestion',settled_at='2026-10-03T00:00:30.000Z'
    WHERE attempt_id=${values.attempt}`.execute(db);
  await expect(
    sql`UPDATE group_work_attempts SET state='failed',input_tokens=NULL,output_tokens=NULL,
      total_tokens=NULL,result_kind='failed',settled_at='2026-10-03T00:00:31.000Z'
      WHERE attempt_id=${values.attempt}`.execute(db),
  ).rejects.toThrow("Observed attempt permits one exact settlement");

  await sql`INSERT INTO group_suggestion_receipts
    (receipt_id,attempt_id,disposition,publication_id,slot_generation,result_digest,created_at)
    VALUES (${"c".repeat(64)},${values.attempt},'no_suggestion',NULL,NULL,${digest},${at})`.execute(
    db,
  );
  await expect(
    sql`DELETE FROM first_funding_claims WHERE claim_id=${values.claim}`.execute(
      db,
    ),
  ).rejects.toThrow();
  await expect(
    sql`DELETE FROM group_work_attempts WHERE attempt_id=${values.attempt}`.execute(
      db,
    ),
  ).rejects.toThrow();
  expect(
    (
      await sql`SELECT receipt_id FROM group_suggestion_receipts
        WHERE attempt_id=${values.attempt}`.execute(db)
    ).rows,
  ).toEqual([{ receipt_id: "c".repeat(64) }]);
  const controlDown = controlObservedWorkMigration.down;
  if (controlDown === undefined)
    throw new Error("Control observed-work migration must support down checks");
  await expect(controlDown(db)).rejects.toThrow(
    "Cannot remove observed saga history",
  );
  expect(
    (
      await sql`SELECT group_id FROM group_work_attempts ORDER BY group_id`.execute(
        db,
      )
    ).rows,
  ).toEqual([
    { group_id: values.group1 },
    { group_id: values.group2 },
    { group_id: "group-third" },
  ]);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
});

test("tenant readiness rejects a missing observed-work migration record or physical table", async () => {
  const db = await openTenant();
  await migrateTenant(db);
  expect(await hasCurrentTenantManifest(db)).toBe(true);
  await sql`DELETE FROM kysely_migration WHERE name='013-observed-work-receipts'`.execute(
    db,
  );
  expect(await hasCurrentTenantManifest(db)).toBe(false);

  const second = await openTenant();
  await migrateTenant(second);
  expect(await hasCurrentTenantManifest(second)).toBe(true);
  await sql`DROP TABLE extraction_work_seals`.execute(second);
  expect(await hasCurrentTenantManifest(second)).toBe(false);

  const third = await openTenant();
  await migrateTenant(third);
  expect(await hasCurrentTenantManifest(third)).toBe(true);
  await sql`DELETE FROM kysely_migration WHERE name='014-observed-snapshot-context-proofs'`.execute(
    third,
  );
  expect(await hasCurrentTenantManifest(third)).toBe(false);

  const fourth = await openTenant();
  await migrateTenant(fourth);
  expect(await hasCurrentTenantManifest(fourth)).toBe(true);
  await sql`DROP TABLE observed_snapshot_context_proofs`.execute(fourth);
  expect(await hasCurrentTenantManifest(fourth)).toBe(false);
});
