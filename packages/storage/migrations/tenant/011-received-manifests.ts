import { sql, type Kysely, type Migration, type Transaction } from "kysely";

export const RECEIVED_BATCHES_SQL = `CREATE TABLE received_batches (
        batch_id TEXT NOT NULL PRIMARY KEY CHECK(length(batch_id) BETWEEN 1 AND 256),
        tenant_id TEXT NOT NULL CHECK(length(tenant_id) BETWEEN 1 AND 256),
        database_name TEXT NOT NULL CHECK(length(database_name) BETWEEN 1 AND 64),
        reservation_id TEXT NOT NULL CHECK(length(reservation_id) BETWEEN 1 AND 256),
        resource_payload TEXT NOT NULL CHECK(length(resource_payload) BETWEEN 1 AND 4096),
        worker_fence INTEGER NOT NULL CHECK(worker_fence BETWEEN 1 AND 9007199254740991),
        scope_payload TEXT NOT NULL CHECK(length(scope_payload) BETWEEN 1 AND 32768),
        scope_id TEXT NOT NULL CHECK(length(scope_id) BETWEEN 1 AND 19),
        window_id TEXT NOT NULL CHECK(length(window_id) BETWEEN 1 AND 19),
        window_after TEXT NOT NULL CHECK(length(window_after) BETWEEN 1 AND 19),
        window_through TEXT NOT NULL CHECK(length(window_through) BETWEEN 1 AND 19),
        window_identity_digest TEXT NOT NULL CHECK(length(window_identity_digest)=64 AND window_identity_digest NOT GLOB '*[^0-9a-f]*'),
        subset_after TEXT NOT NULL CHECK(length(subset_after) BETWEEN 1 AND 19),
        subset_through TEXT NOT NULL CHECK(length(subset_through) BETWEEN 1 AND 19),
        encoder_version INTEGER NOT NULL CHECK(encoder_version=1),
        body_sha256 TEXT NOT NULL CHECK(length(body_sha256)=64 AND body_sha256 NOT GLOB '*[^0-9a-f]*'),
        body_bytes INTEGER NOT NULL CHECK(body_bytes BETWEEN 1 AND 1048576),
        observation_count INTEGER NOT NULL CHECK(observation_count BETWEEN 1 AND 100),
        lease_id TEXT NOT NULL CHECK(length(lease_id) BETWEEN 1 AND 256),
        lease_generation INTEGER NOT NULL CHECK(lease_generation BETWEEN 0 AND 9007199254740991),
        recorded_at TEXT NOT NULL,
        UNIQUE(tenant_id,database_name,batch_id),
        FOREIGN KEY(reservation_id,tenant_id,database_name,resource_payload,worker_fence)
          REFERENCES ingest_fence_claims(reservation_id,tenant_id,database_name,resource_payload,generation)
      )`;

export const RECEIVED_BATCH_MEMBERS_SQL = `CREATE TABLE received_batch_members (
        tenant_id TEXT NOT NULL,
        database_name TEXT NOT NULL,
        batch_id TEXT NOT NULL,
        member_index INTEGER NOT NULL CHECK(member_index BETWEEN 0 AND 99),
        sequence TEXT NOT NULL CHECK(length(sequence) BETWEEN 1 AND 19),
        kind TEXT NOT NULL CHECK(kind IN ('message','edit','delete_part','delete_message')),
        event_id TEXT NOT NULL CHECK(length(event_id) BETWEEN 1 AND 256),
        source_payload TEXT NOT NULL CHECK(length(source_payload) BETWEEN 1 AND 16384),
        observed_at TEXT CHECK(observed_at IS NULL OR length(observed_at) BETWEEN 20 AND 30),
        source_timestamp TEXT CHECK(source_timestamp IS NULL OR length(source_timestamp) BETWEEN 20 AND 30),
        original_message_at TEXT CHECK(original_message_at IS NULL OR length(original_message_at) BETWEEN 20 AND 30),
        PRIMARY KEY(tenant_id,database_name,batch_id,member_index),
        UNIQUE(tenant_id,database_name,batch_id,sequence),
        UNIQUE(tenant_id,database_name,batch_id,kind,event_id),
        FOREIGN KEY(tenant_id,database_name,batch_id) REFERENCES received_batches(tenant_id,database_name,batch_id),
        CHECK((kind='message' AND source_timestamp IS NOT NULL) OR
          (kind!='message' AND source_timestamp IS NULL AND original_message_at IS NULL))
      )`;

export const RECEIVED_STAGE_ATTEMPTS_SQL = `CREATE TABLE received_stage_attempts (
        claim_id TEXT NOT NULL PRIMARY KEY CHECK(length(claim_id) BETWEEN 1 AND 256),
        tenant_id TEXT NOT NULL,
        database_name TEXT NOT NULL,
        batch_id TEXT NOT NULL,
        grant_id TEXT NOT NULL CHECK(length(grant_id) BETWEEN 1 AND 256),
        socket_id TEXT NOT NULL CHECK(length(socket_id) BETWEEN 1 AND 256),
        operation_id TEXT NOT NULL CHECK(length(operation_id) BETWEEN 1 AND 256),
        grant_payload TEXT NOT NULL CHECK(length(grant_payload) BETWEEN 1 AND 65536),
        declaration_payload TEXT NOT NULL CHECK(length(declaration_payload) BETWEEN 1 AND 16384),
        recorded_at TEXT NOT NULL,
        FOREIGN KEY(tenant_id,database_name,batch_id) REFERENCES received_batches(tenant_id,database_name,batch_id)
      )`;

export const tenantReceivedManifestsMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        await sql`CREATE UNIQUE INDEX ingest_fence_claims_received_parent ON ingest_fence_claims
        (reservation_id,tenant_id,database_name,resource_payload,generation)`.execute(
          trx,
        );
        await sql.raw(RECEIVED_BATCHES_SQL).execute(trx);
        await sql.raw(RECEIVED_BATCH_MEMBERS_SQL).execute(trx);
        await sql.raw(RECEIVED_STAGE_ATTEMPTS_SQL).execute(trx);
        for (const table of [
          "received_batches",
          "received_batch_members",
          "received_stage_attempts",
        ]) {
          await sql`CREATE TRIGGER ${sql.id(`${table}_immutable`)} BEFORE UPDATE ON ${sql.id(table)}
          BEGIN SELECT RAISE(ABORT,'Received manifests are immutable'); END`.execute(
            trx,
          );
        }
      });
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        for (const table of [
          "received_stage_attempts",
          "received_batch_members",
          "received_batches",
        ]) {
          const result = await sql<{
            captured: number;
          }>`SELECT EXISTS(SELECT 1 FROM ${sql.id(table)}) AS captured`.execute(
            trx,
          );
          if (result.rows[0]?.captured !== 0)
            throw new Error("Cannot remove received manifest history");
        }
        for (const table of [
          "received_stage_attempts",
          "received_batch_members",
          "received_batches",
        ]) {
          await sql`DROP TABLE ${sql.id(table)}`.execute(trx);
        }
        await sql`DROP INDEX ingest_fence_claims_received_parent`.execute(trx);
      });
  },
};
