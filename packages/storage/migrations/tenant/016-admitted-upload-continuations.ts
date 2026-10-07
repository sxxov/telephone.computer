import { sql, type Kysely, type Migration, type Transaction } from "kysely";

const owner = `tenant_id TEXT NOT NULL CHECK(length(CAST(tenant_id AS BLOB)) BETWEEN 1 AND 1024),
  database_name TEXT NOT NULL CHECK(length(CAST(database_name AS BLOB)) BETWEEN 1 AND 64)`;

export const RECEIVED_CONTINUATION_TABLES = {
  received_batch_continuations: `CREATE TABLE received_batch_continuations (
    continuation_id TEXT NOT NULL PRIMARY KEY CHECK(length(continuation_id)=64 AND continuation_id NOT GLOB '*[^0-9a-f]*'),
    ${owner},
    batch_id TEXT NOT NULL CHECK(length(CAST(batch_id AS BLOB)) BETWEEN 1 AND 1024),
    reservation_id TEXT NOT NULL,
    resource_payload TEXT NOT NULL,
    original_worker_fence INTEGER NOT NULL CHECK(typeof(original_worker_fence)='integer' AND original_worker_fence BETWEEN 1 AND 9007199254740991),
    execution_reservation_id TEXT NOT NULL,
    execution_resource_payload TEXT NOT NULL,
    execution_worker_fence INTEGER NOT NULL CHECK(typeof(execution_worker_fence)='integer' AND execution_worker_fence BETWEEN 1 AND 9007199254740991),
    original_scope_digest TEXT NOT NULL CHECK(length(original_scope_digest)=64 AND original_scope_digest NOT GLOB '*[^0-9a-f]*'),
    window_identity_digest TEXT NOT NULL CHECK(length(window_identity_digest)=64 AND window_identity_digest NOT GLOB '*[^0-9a-f]*'),
    body_sha256 TEXT NOT NULL CHECK(length(body_sha256)=64 AND body_sha256 NOT GLOB '*[^0-9a-f]*'),
    member_digest TEXT NOT NULL CHECK(length(member_digest)=64 AND member_digest NOT GLOB '*[^0-9a-f]*'),
    snapshot_id TEXT NOT NULL,
    member_index INTEGER NOT NULL CHECK(typeof(member_index)='integer' AND member_index BETWEEN 0 AND 99),
    work_key TEXT NOT NULL,
    extraction_receipt_id TEXT NOT NULL REFERENCES extraction_outcomes(processing_receipt_id),
    classification_receipt_id TEXT NOT NULL REFERENCES classification_receipts(receipt_id),
    actor_id TEXT NOT NULL CHECK(length(CAST(actor_id AS BLOB)) BETWEEN 1 AND 1024),
    group_id TEXT NOT NULL CHECK(length(CAST(group_id AS BLOB)) BETWEEN 1 AND 1024),
    assignment_id TEXT NOT NULL CHECK(length(CAST(assignment_id AS BLOB)) BETWEEN 1 AND 1024),
    assignment_epoch INTEGER NOT NULL CHECK(typeof(assignment_epoch)='integer' AND assignment_epoch BETWEEN 0 AND 9007199254740991),
    access_revision INTEGER NOT NULL CHECK(typeof(access_revision)='integer' AND access_revision BETWEEN 0 AND 9007199254740991),
    rule_revision INTEGER NOT NULL CHECK(typeof(rule_revision)='integer' AND rule_revision BETWEEN 0 AND 9007199254740991),
    source_cache_revision INTEGER NOT NULL CHECK(typeof(source_cache_revision)='integer' AND source_cache_revision BETWEEN 0 AND 9007199254740991),
    created_at TEXT NOT NULL CHECK(length(created_at)=24),
    UNIQUE(tenant_id,database_name,batch_id),
    FOREIGN KEY(tenant_id,database_name,batch_id) REFERENCES received_batches(tenant_id,database_name,batch_id),
    FOREIGN KEY(reservation_id,tenant_id,database_name,resource_payload,original_worker_fence)
      REFERENCES ingest_fence_claims(reservation_id,tenant_id,database_name,resource_payload,generation),
    FOREIGN KEY(execution_reservation_id,tenant_id,database_name,execution_resource_payload,execution_worker_fence)
      REFERENCES ingest_fence_claims(reservation_id,tenant_id,database_name,resource_payload,generation),
    FOREIGN KEY(snapshot_id,tenant_id,database_name,batch_id) REFERENCES observed_snapshots(snapshot_id,tenant_id,database_name,batch_id),
    FOREIGN KEY(tenant_id,database_name,batch_id,member_index) REFERENCES snapshot_work_uses(tenant_id,database_name,batch_id,member_index),
    FOREIGN KEY(work_key,tenant_id,database_name) REFERENCES extraction_work_seals(work_key,tenant_id,database_name),
    CHECK(reservation_id<>execution_reservation_id AND original_worker_fence<execution_worker_fence)
  )`,
  received_batch_continuation_sockets: `CREATE TABLE received_batch_continuation_sockets (
    continuation_id TEXT NOT NULL PRIMARY KEY REFERENCES received_batch_continuations(continuation_id),
    grant_id TEXT NOT NULL CHECK(length(CAST(grant_id AS BLOB)) BETWEEN 1 AND 1024),
    socket_id TEXT NOT NULL CHECK(length(CAST(socket_id AS BLOB)) BETWEEN 1 AND 1024),
    lease_id TEXT NOT NULL CHECK(length(CAST(lease_id AS BLOB)) BETWEEN 1 AND 1024),
    lease_generation INTEGER NOT NULL CHECK(typeof(lease_generation)='integer' AND lease_generation BETWEEN 0 AND 9007199254740991),
    created_at TEXT NOT NULL CHECK(length(created_at)=24)
  )`,
  received_batch_continuation_context_proofs: `CREATE TABLE received_batch_continuation_context_proofs (
    continuation_id TEXT NOT NULL PRIMARY KEY REFERENCES received_batch_continuations(continuation_id),
    ${owner},
    batch_id TEXT NOT NULL,
    member_index INTEGER NOT NULL CHECK(typeof(member_index)='integer' AND member_index BETWEEN 0 AND 99),
    snapshot_id TEXT NOT NULL,
    work_key TEXT NOT NULL,
    grant_id TEXT NOT NULL CHECK(length(CAST(grant_id AS BLOB)) BETWEEN 1 AND 1024),
    socket_id TEXT NOT NULL CHECK(length(CAST(socket_id AS BLOB)) BETWEEN 1 AND 1024),
    call_id TEXT NOT NULL CHECK(length(CAST(call_id AS BLOB)) BETWEEN 1 AND 1024),
    ordinal INTEGER NOT NULL CHECK(typeof(ordinal)='integer' AND ordinal BETWEEN 1 AND 8),
    request_digest TEXT NOT NULL CHECK(length(request_digest)=64 AND request_digest NOT GLOB '*[^0-9a-f]*'),
    result_digest TEXT NOT NULL CHECK(length(result_digest)=64 AND result_digest NOT GLOB '*[^0-9a-f]*'),
    semantic_digest TEXT NOT NULL CHECK(length(semantic_digest)=64 AND semantic_digest NOT GLOB '*[^0-9a-f]*'),
    found_row_digest TEXT NOT NULL CHECK(length(found_row_digest)=64 AND found_row_digest NOT GLOB '*[^0-9a-f]*'),
    proof_digest TEXT NOT NULL CHECK(length(proof_digest)=64 AND proof_digest NOT GLOB '*[^0-9a-f]*'),
    created_at TEXT NOT NULL CHECK(length(created_at)=24),
    FOREIGN KEY(snapshot_id,tenant_id,database_name,batch_id) REFERENCES observed_snapshots(snapshot_id,tenant_id,database_name,batch_id),
    FOREIGN KEY(tenant_id,database_name,batch_id,member_index) REFERENCES snapshot_work_uses(tenant_id,database_name,batch_id,member_index),
    FOREIGN KEY(work_key,tenant_id,database_name) REFERENCES extraction_work_seals(work_key,tenant_id,database_name)
  )`,
};

export const tenantAdmittedUploadContinuationsMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        if (
          (await sql`PRAGMA foreign_key_check`.execute(trx)).rows.length !== 0
        )
          throw new Error(
            "Admitted continuation requires valid tenant foreign keys",
          );
        for (const [table, definition] of Object.entries(
          RECEIVED_CONTINUATION_TABLES,
        )) {
          await sql.raw(definition).execute(trx);
          await sql`CREATE TRIGGER ${sql.id(`${table}_immutable`)} BEFORE UPDATE ON ${sql.id(table)}
        BEGIN SELECT RAISE(ABORT,'Admitted continuation history is immutable'); END`.execute(
            trx,
          );
        }
      });
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const tables = Object.keys(RECEIVED_CONTINUATION_TABLES).reverse();
        for (const table of tables) {
          const state = await sql<{
            captured: number;
          }>`SELECT EXISTS(SELECT 1 FROM ${sql.id(table)}) AS captured`.execute(
            trx,
          );
          if (state.rows[0]?.captured !== 0)
            throw new Error("Cannot remove admitted continuation history");
        }
        for (const table of tables)
          await sql`DROP TABLE ${sql.id(table)}`.execute(trx);
      });
  },
};
