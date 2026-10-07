import { sql, type Kysely, type Migration, type Transaction } from "kysely";

const requestingGroup = `actor_id TEXT NOT NULL CHECK(length(CAST(actor_id AS BLOB)) BETWEEN 1 AND 1024),
  session_id TEXT NOT NULL CHECK(length(CAST(session_id AS BLOB)) BETWEEN 1 AND 1024),
  group_id TEXT NOT NULL CHECK(length(CAST(group_id AS BLOB)) BETWEEN 1 AND 1024),
  assignment_id TEXT NOT NULL CHECK(length(CAST(assignment_id AS BLOB)) BETWEEN 1 AND 1024),
  assignment_epoch INTEGER NOT NULL CHECK(typeof(assignment_epoch)='integer' AND assignment_epoch BETWEEN 0 AND 9007199254740991),
  access_revision INTEGER NOT NULL CHECK(typeof(access_revision)='integer' AND access_revision BETWEEN 0 AND 9007199254740991),
  rule_revision INTEGER NOT NULL CHECK(typeof(rule_revision)='integer' AND rule_revision BETWEEN 0 AND 9007199254740991)`;

export const ADMITTED_CONTINUATION_TABLES = {
  admitted_upload_continuations: `CREATE TABLE admitted_upload_continuations (
    continuation_id TEXT NOT NULL PRIMARY KEY CHECK(length(continuation_id)=64 AND continuation_id NOT GLOB '*[^0-9a-f]*'),
    owner_tenant_id TEXT NOT NULL CHECK(length(CAST(owner_tenant_id AS BLOB)) BETWEEN 1 AND 1024),
    database_name TEXT NOT NULL CHECK(length(CAST(database_name AS BLOB)) BETWEEN 1 AND 64),
    batch_id TEXT NOT NULL CHECK(length(CAST(batch_id AS BLOB)) BETWEEN 1 AND 1024),
    operation_id TEXT NOT NULL CHECK(length(CAST(operation_id AS BLOB)) BETWEEN 1 AND 1024),
    original_scope_digest TEXT NOT NULL CHECK(length(original_scope_digest)=64 AND original_scope_digest NOT GLOB '*[^0-9a-f]*'),
    original_reservation_id TEXT NOT NULL CHECK(length(CAST(original_reservation_id AS BLOB)) BETWEEN 1 AND 1024),
    original_resource_payload TEXT NOT NULL CHECK(length(CAST(original_resource_payload AS BLOB)) BETWEEN 1 AND 4096),
    original_worker_fence INTEGER NOT NULL CHECK(typeof(original_worker_fence)='integer' AND original_worker_fence BETWEEN 1 AND 9007199254740991),
    window_identity_digest TEXT NOT NULL CHECK(length(window_identity_digest)=64 AND window_identity_digest NOT GLOB '*[^0-9a-f]*'),
    body_sha256 TEXT NOT NULL CHECK(length(body_sha256)=64 AND body_sha256 NOT GLOB '*[^0-9a-f]*'),
    body_bytes INTEGER NOT NULL CHECK(typeof(body_bytes)='integer' AND body_bytes BETWEEN 1 AND 1048576),
    observation_count INTEGER NOT NULL CHECK(typeof(observation_count)='integer' AND observation_count BETWEEN 1 AND 100),
    member_digest TEXT NOT NULL CHECK(length(member_digest)=64 AND member_digest NOT GLOB '*[^0-9a-f]*'),
    ${requestingGroup},
    source_link_id TEXT NOT NULL CHECK(length(CAST(source_link_id AS BLOB)) BETWEEN 1 AND 1024),
    connection_generation TEXT NOT NULL CHECK(length(connection_generation)=48 AND connection_generation NOT GLOB '*[^0-9a-f]*'),
    link_epoch TEXT NOT NULL CHECK(length(link_epoch)=48 AND link_epoch NOT GLOB '*[^0-9a-f]*'),
    reservation_id TEXT NOT NULL CHECK(length(CAST(reservation_id AS BLOB)) BETWEEN 1 AND 1024),
    resource_payload TEXT NOT NULL CHECK(length(CAST(resource_payload AS BLOB)) BETWEEN 1 AND 4096),
    worker_fence INTEGER NOT NULL CHECK(typeof(worker_fence)='integer' AND worker_fence BETWEEN 1 AND 9007199254740991),
    created_at TEXT NOT NULL CHECK(length(created_at)=24),
    UNIQUE(owner_tenant_id,database_name,batch_id), UNIQUE(actor_id,operation_id),
    FOREIGN KEY(original_reservation_id,original_resource_payload,original_worker_fence)
      REFERENCES ingest_reservations(id,resource_payload,worker_fence),
    FOREIGN KEY(reservation_id,resource_payload,worker_fence)
      REFERENCES ingest_reservations(id,resource_payload,worker_fence),
    CHECK(original_reservation_id<>reservation_id AND original_worker_fence<worker_fence)
  )`,
  admitted_upload_continuation_sockets: `CREATE TABLE admitted_upload_continuation_sockets (
    continuation_id TEXT NOT NULL PRIMARY KEY REFERENCES admitted_upload_continuations(continuation_id),
    grant_id TEXT NOT NULL CHECK(length(CAST(grant_id AS BLOB)) BETWEEN 1 AND 1024),
    socket_id TEXT NOT NULL CHECK(length(CAST(socket_id AS BLOB)) BETWEEN 1 AND 1024),
    lease_id TEXT NOT NULL CHECK(length(CAST(lease_id AS BLOB)) BETWEEN 1 AND 1024),
    lease_generation INTEGER NOT NULL CHECK(typeof(lease_generation)='integer' AND lease_generation BETWEEN 0 AND 9007199254740991),
    created_at TEXT NOT NULL CHECK(length(created_at)=24)
  )`,
  admitted_upload_continuation_suggestion_attempts: `CREATE TABLE admitted_upload_continuation_suggestion_attempts (
    continuation_id TEXT NOT NULL PRIMARY KEY REFERENCES admitted_upload_continuations(continuation_id),
    attempt_id TEXT NOT NULL UNIQUE REFERENCES group_work_attempts(attempt_id),
    reservation_id TEXT NOT NULL,
    resource_payload TEXT NOT NULL,
    worker_fence INTEGER NOT NULL CHECK(typeof(worker_fence)='integer' AND worker_fence BETWEEN 1 AND 9007199254740991),
    funding_claim_id TEXT NOT NULL REFERENCES first_funding_claims(claim_id),
    input_digest TEXT NOT NULL CHECK(length(input_digest)=64 AND input_digest NOT GLOB '*[^0-9a-f]*'),
    material_digest TEXT NOT NULL CHECK(length(material_digest)=64 AND material_digest NOT GLOB '*[^0-9a-f]*'),
    model_revision TEXT NOT NULL CHECK(length(CAST(model_revision AS BLOB)) BETWEEN 1 AND 1024),
    prompt_revision TEXT NOT NULL CHECK(length(CAST(prompt_revision AS BLOB)) BETWEEN 1 AND 1024),
    created_at TEXT NOT NULL CHECK(length(created_at)=24),
    FOREIGN KEY(reservation_id,resource_payload,worker_fence) REFERENCES ingest_reservations(id,resource_payload,worker_fence)
  )`,
  batch_terminal_continuation_acceptances: `CREATE TABLE batch_terminal_continuation_acceptances (
    acceptance_id TEXT NOT NULL PRIMARY KEY REFERENCES batch_terminal_acceptances(acceptance_id),
    continuation_id TEXT NOT NULL UNIQUE REFERENCES admitted_upload_continuations(continuation_id),
    owner_tenant_id TEXT NOT NULL CHECK(length(CAST(owner_tenant_id AS BLOB)) BETWEEN 1 AND 1024),
    batch_id TEXT NOT NULL CHECK(length(CAST(batch_id AS BLOB)) BETWEEN 1 AND 1024),
    continuation_proof_digest TEXT NOT NULL CHECK(length(continuation_proof_digest)=64 AND continuation_proof_digest NOT GLOB '*[^0-9a-f]*'),
    UNIQUE(owner_tenant_id,batch_id)
  )`,
};

export const controlAdmittedUploadContinuationsMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        if (
          (await sql`PRAGMA foreign_key_check`.execute(trx)).rows.length !== 0
        )
          throw new Error(
            "Admitted continuation requires valid control foreign keys",
          );
        for (const [table, definition] of Object.entries(
          ADMITTED_CONTINUATION_TABLES,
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
        const tables = Object.keys(ADMITTED_CONTINUATION_TABLES).reverse();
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
