import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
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
import {
  ADMITTED_CONTINUATION_TABLES,
  controlAdmittedUploadContinuationsMigration,
} from "../../packages/storage/migrations/control/018-admitted-upload-continuations.js";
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
import { tenantSourceRevisionClaimsMigration } from "../../packages/storage/migrations/tenant/012-source-revision-claims.js";
import { tenantObservedWorkMigration } from "../../packages/storage/migrations/tenant/013-observed-work-receipts.js";
import { tenantObservedContextProofsMigration } from "../../packages/storage/migrations/tenant/014-observed-snapshot-context-proofs.js";
import { tenantIngestFenceTerminalsMigration } from "../../packages/storage/migrations/tenant/015-ingest-fence-terminals.js";
import {
  RECEIVED_CONTINUATION_TABLES,
  tenantAdmittedUploadContinuationsMigration,
} from "../../packages/storage/migrations/tenant/016-admitted-upload-continuations.js";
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
import {
  advanceLocalTenantSchema16,
  hasCurrentTenantManifest,
} from "../../packages/control/src/tenants.js";

const controlDbList: Kysely<ControlSchema>[] = [];
const tenantDbList: Kysely<TenantSchema>[] = [];
const directories: string[] = [];
const at = "2026-10-03T01:23:45.123Z";
const digest = "a".repeat(64);
const owner = "tenant-a";
const databaseName = "tenant-a-db";
const batchId = "batch-a";
const snapshotId = "1".repeat(64);
const workKey = "e".repeat(64);
const sourceRefId = "b".repeat(64);
const operationId = "c".repeat(64);
const claimId = "d".repeat(64);
const extractionAttemptId = "f".repeat(64);
const classificationAttemptId = "7".repeat(64);
const extractionReceiptId = "8".repeat(64);
const classificationReceiptId = "9".repeat(64);

const controlThrough017: Record<string, Migration> = {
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
  "017-planned-local-slot-upgrades": controlPlannedLocalSlotUpgradesMigration,
};
const tenantThrough015: Record<string, Migration> = {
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
  "012-source-revision-claims": tenantSourceRevisionClaimsMigration,
  "013-observed-work-receipts": tenantObservedWorkMigration,
  "014-observed-snapshot-context-proofs": tenantObservedContextProofsMigration,
  "015-ingest-fence-terminals": tenantIngestFenceTerminalsMigration,
};
const tenantThrough016 = {
  ...tenantThrough015,
  "016-admitted-upload-continuations":
    tenantAdmittedUploadContinuationsMigration,
};

afterEach(async () => {
  for (const db of tenantDbList) await db.destroy();
  for (const db of controlDbList) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  tenantDbList.length = 0;
  controlDbList.length = 0;
  directories.length = 0;
});

async function tempPath(prefix: string, filename: string): Promise<string> {
  const directory = await makeTempDir(prefix);
  directories.push(directory);
  return `file:${join(directory, filename)}`;
}

async function openControl(
  path: r<string> | undefined = undefined,
): Promise<Kysely<ControlSchema>> {
  const databaseUrl =
    path ?? (await tempPath("telephone-continuation-control-", "control.db"));
  const db = await openControlDatabase(databaseUrl);
  controlDbList.push(db);
  return db;
}

async function openTenant(
  path: r<string> | undefined = undefined,
): Promise<Kysely<TenantSchema>> {
  const databaseUrl =
    path ?? (await tempPath("telephone-continuation-tenant-", "tenant.db"));
  const db = await openTenantDatabase(databaseUrl);
  tenantDbList.push(db);
  return db;
}

async function migrateThrough(
  db: wr<Kysely<ControlSchema> | Kysely<TenantSchema>>,
  migrations: r<Record<string, Migration>>,
): Promise<void> {
  const result = await new Migrator({
    db: db as unknown as Kysely<Record<string, unknown>>,
    provider: {
      async getMigrations() {
        return migrations;
      },
    },
  }).migrateToLatest();
  if (result.error !== undefined) throw result.error;
}

async function seedControlHistory(
  db: wr<Kysely<ControlSchema>>,
): Promise<void> {
  await sql`INSERT INTO tenants (tenant_id,database_name,schema_version,ready,updated_at)
    VALUES ('tenant-a','tenant-a-db',15,1,${at}),('tenant-b','tenant-b-db',15,1,${at})`.execute(
    db,
  );
  for (const [slotId, tenantId] of [
    ["slot-a", "tenant-a"],
    ["slot-b", "tenant-b"],
  ]) {
    await sql`INSERT INTO ingest_worker_slots
      (id,worker_id,machine_id,volume_id,resource_generation,worker_origin,wss_path,
       lifecycle_authority_id,clean_receipt_id,verified_at,credential_digest,state)
      VALUES (${slotId},${`worker-${slotId}`},${`machine-${slotId}`},${`volume-${slotId}`},1,
        'https://worker.example','/ingest',${`authority-${slotId}`},${`receipt-${slotId}`},
        ${at},${slotId === "slot-a" ? "a".repeat(64) : "b".repeat(64)},'active')`.execute(
      db,
    );
    await sql`INSERT INTO ingest_reservations
      (id,tenant_id,slot_id,resource_payload,state,worker_fence,created_at,expires_at,
       activation_receipt,metadata_count)
      VALUES (${`reservation-${slotId}`},${tenantId},${slotId},${JSON.stringify({ slotId })},
        'active',${slotId === "slot-a" ? 4 : 9},${at},'2026-10-03T01:28:45.123Z',
        ${`activation-${slotId}`},0)`.execute(db);
  }
  await sql`INSERT INTO batch_terminal_acceptances
    (acceptance_id,owner_tenant_id,database_name,batch_id,candidate_id,candidate_digest,
     acceptance_digest,registration_id,source_link_id,owner_connection_id,local_connection_id,
     connection_generation,link_epoch,group_id,assignment_id,assignment_epoch,
     access_revision,rule_revision,source_cache_revision,reservation_id,
     resource_payload,worker_fence,terminal_payload,accepted_at)
    VALUES (${"4".repeat(64)},'tenant-a','tenant-a-db',${batchId},${"5".repeat(64)},${digest},
      ${digest},'registration-a','link-a','connection-a',${"1".repeat(48)},${"2".repeat(48)},
      ${"3".repeat(48)},'group-a','assignment-a',1,2,3,4,
      'reservation-slot-a','{"slotId":"slot-a"}',4,'{"accepted":true}',${at})`.execute(
    db,
  );
}

async function insertControlContinuation(
  db: wr<Kysely<ControlSchema>>,
): Promise<void> {
  await sql`INSERT INTO admitted_upload_continuations
    (continuation_id,owner_tenant_id,database_name,batch_id,operation_id,original_scope_digest,
     original_reservation_id,original_resource_payload,original_worker_fence,
     window_identity_digest,body_sha256,body_bytes,observation_count,member_digest,actor_id,
     session_id,group_id,assignment_id,assignment_epoch,access_revision,rule_revision,
     source_link_id,connection_generation,link_epoch,reservation_id,resource_payload,
     worker_fence,created_at)
    VALUES (${"6".repeat(64)},'tenant-a','tenant-a-db',${batchId},'operation-a',${digest},
      'reservation-slot-a','{"slotId":"slot-a"}',4,${digest},${digest},128,1,${digest},
      'actor-a','session-b','group-a','assignment-a',1,2,3,'link-a',${"2".repeat(48)},
      ${"3".repeat(48)},'reservation-slot-b','{"slotId":"slot-b"}',9,${at})`.execute(
    db,
  );
  await sql`INSERT INTO admitted_upload_continuation_sockets
    (continuation_id,grant_id,socket_id,lease_id,lease_generation,created_at)
    VALUES (${"6".repeat(64)},'grant-a','socket-a','lease-a',1,${at})`.execute(
    db,
  );
  await sql`INSERT INTO batch_terminal_continuation_acceptances
    (acceptance_id,continuation_id,owner_tenant_id,batch_id,continuation_proof_digest)
    VALUES (${"4".repeat(64)},${"6".repeat(64)},'tenant-a',${batchId},${digest})`.execute(
    db,
  );
}

async function seedTenantHistory(db: wr<Kysely<TenantSchema>>): Promise<void> {
  await sql`INSERT INTO ingest_fence_claims
    (reservation_id,tenant_id,database_name,resource_payload,generation,recorded_at)
    VALUES ('reservation-old',${owner},${databaseName},'{"slot":"old"}',1,${at}),
      ('reservation-new',${owner},${databaseName},'{"slot":"new"}',2,${at})`.execute(
    db,
  );
  await sql`INSERT INTO received_batches
    (batch_id,tenant_id,database_name,reservation_id,resource_payload,worker_fence,
     scope_payload,scope_id,window_id,window_after,window_through,window_identity_digest,
     subset_after,subset_through,encoder_version,body_sha256,body_bytes,observation_count,
     lease_id,lease_generation,recorded_at)
    VALUES (${batchId},${owner},${databaseName},'reservation-old','{"slot":"old"}',1,
      '{"scope":"saved"}','1','2','0','2',${digest},'1','2',1,${digest},128,1,'lease-old',0,${at})`.execute(
    db,
  );
  await sql`INSERT INTO received_batch_members
    (tenant_id,database_name,batch_id,member_index,sequence,kind,event_id,source_payload,
     observed_at,source_timestamp,original_message_at)
    VALUES (${owner},${databaseName},${batchId},0,'1','message','event-a',
      '{"network":"whatsapp","messageId":"message-a"}',${at},${at},${at})`.execute(
    db,
  );
  await sql`INSERT INTO received_stage_attempts
    (claim_id,tenant_id,database_name,batch_id,grant_id,socket_id,operation_id,grant_payload,
     declaration_payload,recorded_at)
    VALUES ('stage-a',${owner},${databaseName},${batchId},'grant-old','socket-old','stage-op',
      '{"grant":"old"}','{"declaration":"saved"}',${at})`.execute(db);
  await sql`INSERT INTO source_refs
    (id,message_key,connection_id,network,account_id,realm_id,conversation_id,message_id,
     revision_id,observed_at,parent_key,part_present,part_id,status)
    VALUES (${sourceRefId},'message-key-a','connection-a','whatsapp','account-a',NULL,'chat-a',
      'message-a',NULL,${at},'parent-a',0,NULL,'present')`.execute(db);
  await sql`INSERT INTO source_change_intents
    (id,parent_key,kind,operation_payload,result_ref_id,parent_generation,invalidated_memories,
     created_at,processed_at,original_message_at_exact)
    VALUES (${operationId},'parent-a','upsert','{"operation":"frozen"}',${sourceRefId},1,0,
      ${at},NULL,'2026-10-03T01:23:45.123456789Z')`.execute(db);
  await sql`INSERT INTO source_admission_proposals
    (operation_id,tenant_id,database_name,batch_id,member_index,reservation_id,resource_payload,
     worker_fence,owner_connection_id,claim_id,key_payload,semantic_digest,operation_payload,
     original_message_at_exact,expected_parent_generation,source_ref_id,observed_at)
    VALUES (${operationId},${owner},${databaseName},${batchId},0,'reservation-old','{"slot":"old"}',
      1,'connection-a',${claimId},'[1,"key"]',${digest},'{"operation":"frozen"}',
      '2026-10-03T01:23:45.123456789Z',0,${sourceRefId},${at})`.execute(db);
  await sql`INSERT INTO source_revision_claims
    (claim_id,tenant_id,database_name,key_payload,semantic_digest,winning_operation_id,
     source_ref_id,parent_generation)
    VALUES (${claimId},${owner},${databaseName},'[1,"key"]',${digest},${operationId},${sourceRefId},1)`.execute(
    db,
  );
  await sql`INSERT INTO source_admission_observations
    (tenant_id,database_name,batch_id,member_index,operation_id,claim_id,winning_operation_id,
     replay_operation_id)
    VALUES (${owner},${databaseName},${batchId},0,${operationId},${claimId},${operationId},NULL)`.execute(
    db,
  );
  await sql`INSERT INTO observed_snapshots
    (snapshot_id,tenant_id,database_name,owner_connection_id,link_epoch,chat_key,source_day,
     scope_id,window_id,window_identity_digest,batch_id,body_sha256,member_count,member_digest,
     source_head_digest,context_proof_payload,created_at)
    VALUES (${snapshotId},${owner},${databaseName},'connection-a',${"2".repeat(48)},'chat-a',
      '2026-10-03','1','2',${digest},${batchId},${digest},1,${digest},${digest},
      '{"grantId":"grant-old","socketId":"socket-old","callId":"call-old","ordinal":1,"requestDigest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","resultDigest":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}',${at})`.execute(
    db,
  );
  await sql`INSERT INTO observed_snapshot_members
    (snapshot_id,ordinal,tenant_id,database_name,batch_id,member_index,item_disposition)
    VALUES (${snapshotId},0,${owner},${databaseName},${batchId},0,'admitted')`.execute(
    db,
  );
  await sql`INSERT INTO observed_snapshot_admitted_sources
    (snapshot_id,ordinal,item_disposition,tenant_id,database_name,batch_id,member_index,
     operation_id,claim_id,winning_operation_id,source_ref_id,message_key,semantic_digest,
     parent_generation,original_message_at_exact)
    VALUES (${snapshotId},0,'admitted',${owner},${databaseName},${batchId},0,${operationId},
      ${claimId},${operationId},${sourceRefId},'message-key-a',${digest},1,
      '2026-10-03T01:23:45.123456789Z')`.execute(db);
  await sql`INSERT INTO extraction_work_seals
    (work_key,base_key,tenant_id,database_name,owner_connection_id,chat_key,source_start_at,
     source_end_at,time_zone,source_set_digest,context_material_digest,prior_head_digest,
     model_revision,prompt_revision,extraction_version,created_at)
    VALUES (${workKey},${"5".repeat(64)},${owner},${databaseName},'connection-a','chat-a',
      '2026-10-03T00:00:00.000Z','2026-10-04T00:00:00.000Z','UTC',${digest},${digest},${digest},
      'gpt-6-luna','prompt-v1','extract-v1',${at})`.execute(db);
  await sql`INSERT INTO extraction_work_sources
    (work_key,ordinal,source_ref_id,message_key,parent_generation,revision_id,
     normalized_content_digest,role)
    VALUES (${workKey},0,${sourceRefId},'message-key-a',1,NULL,${digest},'source')`.execute(
    db,
  );
  await sql`INSERT INTO snapshot_work_uses
    (tenant_id,database_name,batch_id,member_index,snapshot_id,snapshot_ordinal,work_key)
    VALUES (${owner},${databaseName},${batchId},0,${snapshotId},0,${workKey})`.execute(
    db,
  );
  await sql`INSERT INTO processing_receipts
    (job_key,receipt_id,funding_group_id,worker_fence,memory_id,committed_at,semantic_digest,outcome)
    VALUES (${workKey},${extractionReceiptId},'group-a',1,NULL,${at},${digest},'no_candidate')`.execute(
    db,
  );
  await sql`INSERT INTO extraction_attempts
    (attempt_id,work_key,attempt_ordinal,funding_claim_id,provider,model_revision,prompt_revision,
     input_digest,reserved_at,deadline_at,state,input_tokens,output_tokens,total_tokens,result_kind,settled_at)
    VALUES (${extractionAttemptId},${workKey},1,${claimId},'openai','gpt-6-luna','prompt-v1',
      ${digest},${at},'2026-10-03T01:28:45.123Z','known',1,1,2,'no_candidate',${at})`.execute(
    db,
  );
  await sql`INSERT INTO extraction_outcomes
    (work_key,attempt_id,disposition,parsed_result_digest,processing_receipt_id,created_at)
    VALUES (${workKey},${extractionAttemptId},'no_candidate',${digest},${extractionReceiptId},${at})`.execute(
    db,
  );
  await sql`INSERT INTO classification_attempts
    (attempt_id,work_key,attempt_ordinal,funding_claim_id,provider,model_revision,prompt_revision,
     input_digest,reserved_at,deadline_at,source_ref_id,classification_revision,state,input_tokens,
     output_tokens,total_tokens,result_kind,settled_at)
    VALUES (${classificationAttemptId},${workKey},1,${claimId},'openai','gpt-6-luna','prompt-v1',
      ${digest},${at},'2026-10-03T01:28:45.123Z',${sourceRefId},'class-v1','known',1,1,2,
      'classified',${at})`.execute(db);
  await sql`INSERT INTO classification_receipts
    (receipt_id,source_ref_id,classification_revision,model_revision,prompt_revision,input_digest,
     replyable,output_digest,attempt_id,created_at)
    VALUES (${classificationReceiptId},${sourceRefId},'class-v1','gpt-6-luna','prompt-v1',
      ${digest},0,${digest},${classificationAttemptId},${at})`.execute(db);
}

async function runMigrationDown(
  migration: r<Migration>,
  db: wr<Kysely<ControlSchema> | Kysely<TenantSchema>>,
): Promise<void> {
  const down = migration.down;
  if (down === undefined) throw new Error("Migration has no down step");
  await down(db as unknown as Kysely<Record<string, unknown>>);
}

async function tableRows(
  db: r<Kysely<TenantSchema>>,
  tables: r<readonly string[]>,
) {
  const rows: Record<string, unknown[]> = {};
  for (const table of tables)
    rows[table] = (
      await sql`SELECT * FROM ${sql.table(table)} ORDER BY rowid`.execute(db)
    ).rows;
  return rows;
}

async function everyTenantRow(db: r<Kysely<TenantSchema>>) {
  const tableNames = (
    await sql<{ name: string }>`SELECT name FROM sqlite_schema
      WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'kysely_migration'
      ORDER BY name`.execute(db)
  ).rows.map((row: r<{ name: string }>) => row.name);
  const rows: Record<string, unknown[]> = {};
  for (const table of tableNames)
    rows[table] = (
      await sql`SELECT * FROM ${sql.table(table)} ORDER BY rowid`.execute(db)
    ).rows;
  return rows;
}

test("local tenant catalog 15 advances only the control schema version after catalog 16 is verified", async () => {
  const { control, tenant } = await oldTenantFixture();
  const originalControl = await controlRegistryRows(control);
  const beforeMigration = await everyTenantRow(tenant);
  const oldRegistry = await tenantRegistry(control);
  await expect(
    advanceLocalTenantSchema16(control, tenant, {
      tenantId: owner,
      databaseName,
      oldRegistryDigest: shaJSON(oldRegistry),
      newRegistryDigest: digest,
    }),
  ).rejects.toThrow("Local tenant schema identity or manifest mismatch");
  expect(await controlRegistryRows(control)).toEqual(originalControl);
  expect(await everyTenantRow(tenant)).toEqual(beforeMigration);

  await migrateThrough(tenant, tenantThrough016);
  expect(await hasCurrentTenantManifest(tenant)).toBe(true);
  const tenantBeforeAdvance = await everyTenantRow(tenant);
  const readyRegistry = await tenantRegistry(control);
  expect(readyRegistry).toMatchObject({
    tenant_id: owner,
    database_name: databaseName,
    ready: 1,
    schema_version: 15,
    state: "ready",
  });
  const newRegistry = { ...readyRegistry, schema_version: 16 };

  await advanceLocalTenantSchema16(control, tenant, {
    tenantId: owner,
    databaseName,
    oldRegistryDigest: shaJSON(readyRegistry),
    newRegistryDigest: shaJSON(newRegistry),
  });

  const advancedRegistry = await tenantRegistry(control);
  expect(advancedRegistry).toEqual(newRegistry);
  expect(await controlRegistryRows(control)).toEqual({
    tenants: originalControl.tenants.map((row) => ({
      ...(row as Record<string, unknown>),
      schema_version: 16,
    })),
    operations: originalControl.operations,
  });
  expect(await everyTenantRow(tenant)).toEqual(tenantBeforeAdvance);

  await expect(
    advanceLocalTenantSchema16(control, tenant, {
      tenantId: owner,
      databaseName,
      oldRegistryDigest: shaJSON(advancedRegistry),
      newRegistryDigest: shaJSON(advancedRegistry),
    }),
  ).rejects.toThrow("Local tenant schema registry changed");
  expect(await controlRegistryRows(control)).toEqual({
    tenants: originalControl.tenants.map((row) => ({
      ...(row as Record<string, unknown>),
      schema_version: 16,
    })),
    operations: originalControl.operations,
  });
});

test("local tenant schema advancement rolls back stale digests and refuses a wrong owner or database", async () => {
  const { control, tenant } = await oldTenantFixture();
  await migrateThrough(tenant, tenantThrough016);
  const baseline = await controlRegistryRows(control);
  const oldRegistry = await tenantRegistry(control);
  const expected = {
    tenantId: owner,
    databaseName,
    oldRegistryDigest: shaJSON(oldRegistry),
    newRegistryDigest: shaJSON({ ...oldRegistry, schema_version: 16 }),
  };

  await expect(
    advanceLocalTenantSchema16(control, tenant, {
      ...expected,
      oldRegistryDigest: digest,
    }),
  ).rejects.toThrow("Local tenant schema registry changed");
  await expect(
    advanceLocalTenantSchema16(control, tenant, {
      ...expected,
      newRegistryDigest: "f".repeat(64),
    }),
  ).rejects.toThrow("Local tenant schema registry result mismatch");
  await expect(
    advanceLocalTenantSchema16(control, tenant, {
      ...expected,
      tenantId: "tenant-other",
    }),
  ).rejects.toThrow("Local tenant schema identity or manifest mismatch");
  await expect(
    advanceLocalTenantSchema16(control, tenant, {
      ...expected,
      databaseName: "tenant-other-db",
    }),
  ).rejects.toThrow("Local tenant schema identity or manifest mismatch");
  expect(await controlRegistryRows(control)).toEqual(baseline);
});

async function insertTenantContinuation(
  db: wr<Kysely<TenantSchema>>,
): Promise<void> {
  await sql`INSERT INTO received_batch_continuations
    (continuation_id,tenant_id,database_name,batch_id,reservation_id,resource_payload,
     original_worker_fence,execution_reservation_id,execution_resource_payload,
     execution_worker_fence,original_scope_digest,window_identity_digest,body_sha256,
     member_digest,snapshot_id,member_index,work_key,extraction_receipt_id,
     classification_receipt_id,actor_id,group_id,assignment_id,assignment_epoch,
     access_revision,rule_revision,source_cache_revision,created_at)
    VALUES (${"6".repeat(64)},${owner},${databaseName},${batchId},'reservation-old',
      '{"slot":"old"}',1,'reservation-new','{"slot":"new"}',2,${digest},${digest},${digest},
      ${digest},${snapshotId},0,${workKey},${extractionReceiptId},${classificationReceiptId},
      'actor-a','group-a','assignment-a',1,2,3,4,${at})`.execute(db);
  await sql`INSERT INTO received_batch_continuation_sockets
    (continuation_id,grant_id,socket_id,lease_id,lease_generation,created_at)
    VALUES (${"6".repeat(64)},'grant-new','socket-new','lease-new',1,${at})`.execute(
    db,
  );
  await sql`INSERT INTO received_batch_continuation_context_proofs
    (continuation_id,tenant_id,database_name,batch_id,member_index,snapshot_id,work_key,
     grant_id,socket_id,call_id,ordinal,request_digest,result_digest,semantic_digest,
     found_row_digest,proof_digest,created_at)
    VALUES (${"6".repeat(64)},${owner},${databaseName},${batchId},0,${snapshotId},${workKey},
      'grant-new','socket-new','call-new',1,${digest},${digest},${digest},${digest},${digest},${at})`.execute(
    db,
  );
}

async function insertReadyLocalTenant(
  control: wr<Kysely<ControlSchema>>,
  tenant: wr<Kysely<TenantSchema>>,
): Promise<void> {
  await sql`INSERT INTO tenants
    (tenant_id,database_name,schema_version,ready,updated_at)
    VALUES (${owner},${databaseName},15,1,${at})`.execute(control);
  await sql`INSERT INTO tenant_operations
    (tenant_id,operation_id,generation,state,error_code,updated_at)
    VALUES (${owner},'provision-operation-a',3,'ready',NULL,${at})`.execute(
    control,
  );
  await sql`INSERT INTO tenant_identity (id,tenant_id,database_name,created_at)
    VALUES (1,${owner},${databaseName},${at})`.execute(tenant);
}

async function tenantRegistry(
  db: r<Kysely<ControlSchema>>,
): Promise<Record<string, unknown>> {
  const row = await db
    .selectFrom("tenants as tenant")
    .innerJoin(
      "tenant_operations as operation",
      "operation.tenant_id",
      "tenant.tenant_id",
    )
    .selectAll("operation")
    .select(["tenant.database_name", "tenant.ready", "tenant.schema_version"])
    .where("tenant.tenant_id", "=", owner)
    .executeTakeFirst();
  if (row === undefined) throw new Error("Tenant registry fixture is missing");
  return row;
}

function shaJSON<T>(value: r<T>): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function controlRegistryRows(
  db: r<Kysely<ControlSchema>>,
): Promise<{ tenants: unknown[]; operations: unknown[] }> {
  return {
    tenants: (await sql`SELECT * FROM tenants ORDER BY tenant_id`.execute(db))
      .rows,
    operations: (
      await sql`SELECT * FROM tenant_operations ORDER BY tenant_id`.execute(db)
    ).rows,
  };
}

async function oldTenantFixture(): Promise<{
  control: Kysely<ControlSchema>;
  tenant: Kysely<TenantSchema>;
}> {
  const control = await openControl();
  await migrateControl(control);
  const tenant = await openTenant();
  await migrateThrough(tenant, tenantThrough015);
  await insertReadyLocalTenant(control, tenant);
  return { control, tenant };
}

test("control 018 preserves prior rows and keeps continuation history immutable", async () => {
  const controlPath = await tempPath("telephone-continuation-control-", "control.db");
  const db = await openControl(controlPath);
  await migrateThrough(db, controlThrough017);
  await seedControlHistory(db);
  const oldRows = {
    tenants: (await sql`SELECT * FROM tenants ORDER BY tenant_id`.execute(db))
      .rows,
    reservations: (
      await sql`SELECT * FROM ingest_reservations ORDER BY id`.execute(db)
    ).rows,
    acceptances: (
      await sql`SELECT * FROM batch_terminal_acceptances ORDER BY acceptance_id`.execute(
        db,
      )
    ).rows,
  };
  await migrateControl(db);
  expect({
    tenants: (await sql`SELECT * FROM tenants ORDER BY tenant_id`.execute(db))
      .rows,
    reservations: (
      await sql`SELECT * FROM ingest_reservations ORDER BY id`.execute(db)
    ).rows,
    acceptances: (
      await sql`SELECT * FROM batch_terminal_acceptances ORDER BY acceptance_id`.execute(
        db,
      )
    ).rows,
  }).toEqual(oldRows);

  const definitions: Record<string, string> = {};
  for (const [table, expected] of Object.entries(
    ADMITTED_CONTINUATION_TABLES,
  )) {
    const row = await sql<{
      sql: string;
    }>`SELECT sql FROM sqlite_schema WHERE type='table' AND name=${table}`.execute(
      db,
    );
    expect(row.rows[0]?.sql?.replace(/\s+/gu, " ").trim()).toBe(
      expected.replace(/\s+/gu, " ").trim(),
    );
    definitions[table] = expected;
    const trigger = await sql<{
      sql: string;
    }>`SELECT sql FROM sqlite_schema WHERE type='trigger' AND name=${`${table}_immutable`}`.execute(
      db,
    );
    expect(trigger.rows[0]?.sql?.replace(/\s+/gu, " ").trim()).toBe(
      `CREATE TRIGGER "${table}_immutable" BEFORE UPDATE ON "${table}" BEGIN SELECT RAISE(ABORT,'Admitted continuation history is immutable'); END`,
    );
  }
  await insertControlContinuation(db);
  await db.destroy();
  controlDbList.splice(controlDbList.indexOf(db), 1);
  const reopened = await openControl(controlPath);
  expect((await sql`PRAGMA foreign_key_check`.execute(reopened)).rows).toEqual(
    [],
  );
  expect(
    (
      await sql`SELECT continuation_id FROM admitted_upload_continuations`.execute(
        reopened,
      )
    ).rows,
  ).toEqual([{ continuation_id: "6".repeat(64) }]);
  const controlContinuationFks = (
    await sql<{
      table: string;
      from: string;
    }>`PRAGMA foreign_key_list(admitted_upload_continuations)`.execute(reopened)
  ).rows;
  expect(
    [
      ...new Set(
        controlContinuationFks
          .filter(
            (fk: r<{ table: string; from: string }>) =>
              fk.table === "ingest_reservations" &&
              (fk.from === "original_reservation_id" ||
                fk.from === "reservation_id"),
          )
          .map((fk: r<{ table: string; from: string }>) => fk.from),
      ),
    ].sort(),
  ).toEqual(["original_reservation_id", "reservation_id"]);
  for (const [table, key] of [
    ["admitted_upload_continuations", "continuation_id"],
    ["admitted_upload_continuation_sockets", "continuation_id"],
    ["batch_terminal_continuation_acceptances", "acceptance_id"],
  ] as const) {
    await expect(
      sql`UPDATE ${sql.table(table)} SET ${sql.id(key)}=${sql.id(key)} WHERE ${sql.id(key)}=${table === "batch_terminal_continuation_acceptances" ? "4".repeat(64) : "6".repeat(64)}`.execute(
        reopened,
      ),
    ).rejects.toThrow("Admitted continuation history is immutable");
  }
  await expect(
    runMigrationDown(controlAdmittedUploadContinuationsMigration, reopened),
  ).rejects.toThrow("Cannot remove admitted continuation history");
  await expect(
    sql`DELETE FROM admitted_upload_continuations WHERE continuation_id=${"6".repeat(64)}`.execute(
      reopened,
    ),
  ).rejects.toThrow();
  await sql`DELETE FROM batch_terminal_continuation_acceptances WHERE acceptance_id=${"4".repeat(64)}`.execute(
    reopened,
  );
  await sql`DELETE FROM admitted_upload_continuation_sockets WHERE continuation_id=${"6".repeat(64)}`.execute(
    reopened,
  );
  await sql`DELETE FROM admitted_upload_continuations WHERE continuation_id=${"6".repeat(64)}`.execute(
    reopened,
  );
  await runMigrationDown(controlAdmittedUploadContinuationsMigration, reopened);
});

test("tenant 016 preserves admitted known receipts and binds continuation parents", async () => {
  const tenantPath = await tempPath("telephone-continuation-tenant-", "tenant.db");
  const db = await openTenant(tenantPath);
  await migrateThrough(db, tenantThrough015);
  await seedTenantHistory(db);
  const preservedTables = [
    "received_batches",
    "received_batch_members",
    "received_stage_attempts",
    "observed_snapshots",
    "observed_snapshot_members",
    "observed_snapshot_admitted_sources",
    "snapshot_work_uses",
    "extraction_attempts",
    "extraction_outcomes",
    "classification_attempts",
    "classification_receipts",
    "processing_receipts",
  ] as const;
  const priorRows = await tableRows(db, preservedTables);
  await migrateTenant(db);
  expect(await tableRows(db, preservedTables)).toEqual(priorRows);
  const migrations = (
    await sql<{
      name: string;
    }>`SELECT name FROM kysely_migration ORDER BY name`.execute(db)
  ).rows.map((row: r<{ name: string }>) => row.name);
  expect(migrations.at(-1)).toBe("016-admitted-upload-continuations");

  for (const [table, expected] of Object.entries(
    RECEIVED_CONTINUATION_TABLES,
  )) {
    const row = await sql<{
      sql: string;
    }>`SELECT sql FROM sqlite_schema WHERE type='table' AND name=${table}`.execute(
      db,
    );
    expect(row.rows[0]?.sql?.replace(/\s+/gu, " ").trim()).toBe(
      expected.replace(/\s+/gu, " ").trim(),
    );
    const trigger = await sql<{
      sql: string;
    }>`SELECT sql FROM sqlite_schema WHERE type='trigger' AND name=${`${table}_immutable`}`.execute(
      db,
    );
    expect(trigger.rows[0]?.sql?.replace(/\s+/gu, " ").trim()).toBe(
      `CREATE TRIGGER "${table}_immutable" BEFORE UPDATE ON "${table}" BEGIN SELECT RAISE(ABORT,'Admitted continuation history is immutable'); END`,
    );
  }
  await insertTenantContinuation(db);
  await db.destroy();
  tenantDbList.splice(tenantDbList.indexOf(db), 1);
  const reopened = await openTenant(tenantPath);
  expect(await tableRows(reopened, preservedTables)).toEqual(priorRows);
  expect(await hasCurrentTenantManifest(reopened)).toBe(true);
  expect(
    (
      await sql`SELECT continuation_id FROM received_batch_continuations`.execute(
        reopened,
      )
    ).rows,
  ).toEqual([{ continuation_id: "6".repeat(64) }]);
  expect((await sql`PRAGMA foreign_key_check`.execute(reopened)).rows).toEqual(
    [],
  );
  for (const table of Object.keys(RECEIVED_CONTINUATION_TABLES)) {
    await expect(
      sql`UPDATE ${sql.table(table)} SET rowid=rowid WHERE rowid=1`.execute(
        reopened,
      ),
    ).rejects.toThrow("Admitted continuation history is immutable");
  }
  await expect(
    sql`INSERT INTO received_batch_continuation_context_proofs
    (continuation_id,tenant_id,database_name,batch_id,member_index,snapshot_id,work_key,
     grant_id,socket_id,call_id,ordinal,request_digest,result_digest,semantic_digest,
     found_row_digest,proof_digest,created_at)
    VALUES ('${"7".repeat(64)}',${owner},${databaseName},${batchId},0,${snapshotId},${workKey},
      'grant-new','socket-new','missing-parent-call',2,${digest},${digest},${digest},${digest},${digest},${at})`.execute(
      db,
    ),
  ).rejects.toThrow();
  const continuationFks = (
    await sql<{
      table: string;
      from: string;
      to: string;
    }>`PRAGMA foreign_key_list(received_batch_continuations)`.execute(reopened)
  ).rows;
  expect(
    continuationFks
      .filter(
        (fk: r<{ table: string; from: string }>) =>
          fk.table === "ingest_fence_claims",
      )
      .map((fk: r<{ table: string; from: string }>) => fk.from)
      .filter(
        (column) =>
          column === "execution_reservation_id" || column === "reservation_id",
      )
      .filter(
        (column, index, all: r<string[]>) => all.indexOf(column) === index,
      )
      .sort(),
  ).toEqual(["execution_reservation_id", "reservation_id"]);
  await expect(
    sql`DELETE FROM received_batch_continuations WHERE continuation_id=${"6".repeat(64)}`.execute(
      reopened,
    ),
  ).rejects.toThrow();
  await expect(
    runMigrationDown(tenantAdmittedUploadContinuationsMigration, reopened),
  ).rejects.toThrow("Cannot remove admitted continuation history");
  await sql`DELETE FROM received_batch_continuation_context_proofs WHERE continuation_id=${"6".repeat(64)}`.execute(
    reopened,
  );
  await sql`DELETE FROM received_batch_continuation_sockets WHERE continuation_id=${"6".repeat(64)}`.execute(
    reopened,
  );
  await sql`DELETE FROM received_batch_continuations WHERE continuation_id=${"6".repeat(64)}`.execute(
    reopened,
  );
  await runMigrationDown(tenantAdmittedUploadContinuationsMigration, reopened);
});
