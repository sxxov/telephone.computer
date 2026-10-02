import { sql, type Kysely, type Migration, type Transaction } from "kysely";

const exactTime = `original_message_at_exact TEXT NOT NULL CHECK(length(original_message_at_exact)=30 AND
  original_message_at_exact GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]Z')`;
const memberColumns = `tenant_id TEXT NOT NULL CHECK(length(tenant_id) BETWEEN 1 AND 256),
  database_name TEXT NOT NULL CHECK(length(database_name) BETWEEN 1 AND 64),
  batch_id TEXT NOT NULL CHECK(length(batch_id) BETWEEN 1 AND 256),
  member_index INTEGER NOT NULL CHECK(member_index BETWEEN 0 AND 99)`;
const memberForeignKey = `FOREIGN KEY(tenant_id,database_name,batch_id,member_index)
  REFERENCES received_batch_members(tenant_id,database_name,batch_id,member_index)`;
const proposalForeignKey = `FOREIGN KEY(operation_id,tenant_id,database_name,batch_id,member_index)
  REFERENCES source_admission_proposals(operation_id,tenant_id,database_name,batch_id,member_index)`;
const semanticDigest = `semantic_digest TEXT NOT NULL CHECK(length(semantic_digest)=64 AND semantic_digest NOT GLOB '*[^0-9a-f]*')`;
const operationPayload = `operation_payload TEXT NOT NULL CHECK(length(CAST(operation_payload AS BLOB)) BETWEEN 1 AND 32768)`;

export const SOURCE_ADMISSION_TABLES = {
  source_admission_proposals: `CREATE TABLE source_admission_proposals (
    operation_id TEXT NOT NULL PRIMARY KEY CHECK(length(operation_id)=64 AND operation_id NOT GLOB '*[^0-9a-f]*'),
    ${memberColumns},
    reservation_id TEXT NOT NULL CHECK(length(reservation_id) BETWEEN 1 AND 256),
    resource_payload TEXT NOT NULL CHECK(length(resource_payload) BETWEEN 1 AND 4096),
    worker_fence INTEGER NOT NULL CHECK(worker_fence BETWEEN 1 AND 9007199254740991),
    owner_connection_id TEXT NOT NULL CHECK(length(owner_connection_id) BETWEEN 1 AND 256),
    claim_id TEXT NOT NULL CHECK(length(claim_id)=64 AND claim_id NOT GLOB '*[^0-9a-f]*'),
    key_payload TEXT NOT NULL CHECK(length(CAST(key_payload AS BLOB)) BETWEEN 1 AND 16384),
    ${semanticDigest}, ${operationPayload}, ${exactTime},
    expected_parent_generation INTEGER NOT NULL CHECK(expected_parent_generation BETWEEN 0 AND 9007199254740991),
    source_ref_id TEXT NOT NULL CHECK(length(source_ref_id)=64 AND source_ref_id NOT GLOB '*[^0-9a-f]*'),
    observed_at TEXT NOT NULL,
    UNIQUE(tenant_id,database_name,batch_id,member_index),
    UNIQUE(operation_id,tenant_id,database_name,batch_id,member_index),
    UNIQUE(operation_id,tenant_id,database_name),
    ${memberForeignKey}
  )`,
  source_revision_claims: `CREATE TABLE source_revision_claims (
    claim_id TEXT NOT NULL PRIMARY KEY CHECK(length(claim_id)=64 AND claim_id NOT GLOB '*[^0-9a-f]*'),
    tenant_id TEXT NOT NULL CHECK(length(tenant_id) BETWEEN 1 AND 256),
    database_name TEXT NOT NULL CHECK(length(database_name) BETWEEN 1 AND 64),
    key_payload TEXT NOT NULL UNIQUE CHECK(length(CAST(key_payload AS BLOB)) BETWEEN 1 AND 16384),
    ${semanticDigest},
    winning_operation_id TEXT NOT NULL REFERENCES source_change_intents(id),
    source_ref_id TEXT NOT NULL REFERENCES source_refs(id),
    parent_generation INTEGER NOT NULL CHECK(parent_generation BETWEEN 1 AND 9007199254740991),
    UNIQUE(claim_id,tenant_id,database_name),
    UNIQUE(claim_id,tenant_id,database_name,semantic_digest),
    UNIQUE(claim_id,tenant_id,database_name,winning_operation_id),
    UNIQUE(claim_id,tenant_id,database_name,winning_operation_id,source_ref_id,parent_generation,semantic_digest),
    FOREIGN KEY(winning_operation_id,tenant_id,database_name)
      REFERENCES source_admission_proposals(operation_id,tenant_id,database_name)
  )`,
  source_claim_replay_receipts: `CREATE TABLE source_claim_replay_receipts (
    operation_id TEXT NOT NULL PRIMARY KEY,
    ${memberColumns},
    claim_id TEXT NOT NULL,
    ${semanticDigest}, ${operationPayload}, ${exactTime},
    winning_operation_id TEXT NOT NULL REFERENCES source_change_intents(id),
    source_ref_id TEXT NOT NULL REFERENCES source_refs(id),
    parent_generation INTEGER NOT NULL CHECK(parent_generation BETWEEN 1 AND 9007199254740991),
    UNIQUE(operation_id,tenant_id,database_name,batch_id,member_index),
    UNIQUE(tenant_id,database_name,batch_id,member_index),
    ${proposalForeignKey}, ${memberForeignKey},
    FOREIGN KEY(claim_id,tenant_id,database_name,winning_operation_id,source_ref_id,parent_generation,semantic_digest)
      REFERENCES source_revision_claims(claim_id,tenant_id,database_name,winning_operation_id,source_ref_id,parent_generation,semantic_digest)
  )`,
  source_admission_conflicts: `CREATE TABLE source_admission_conflicts (
    operation_id TEXT NOT NULL PRIMARY KEY,
    ${memberColumns},
    claim_id TEXT NOT NULL,
    ${semanticDigest},
    winning_digest TEXT NOT NULL CHECK(length(winning_digest)=64 AND winning_digest NOT GLOB '*[^0-9a-f]*'),
    reason TEXT NOT NULL CHECK(reason='semantic_conflict'),
    ${operationPayload}, ${exactTime},
    CHECK(semantic_digest != winning_digest),
    ${proposalForeignKey}, ${memberForeignKey},
    FOREIGN KEY(claim_id,tenant_id,database_name,winning_digest)
      REFERENCES source_revision_claims(claim_id,tenant_id,database_name,semantic_digest)
  )`,
  source_admission_observations: `CREATE TABLE source_admission_observations (
    ${memberColumns},
    operation_id TEXT NOT NULL UNIQUE,
    claim_id TEXT NOT NULL,
    winning_operation_id TEXT REFERENCES source_change_intents(id),
    replay_operation_id TEXT,
    PRIMARY KEY(tenant_id,database_name,batch_id,member_index),
    CHECK((winning_operation_id IS NOT NULL AND replay_operation_id IS NULL AND winning_operation_id=operation_id)
      OR (winning_operation_id IS NULL AND replay_operation_id IS NOT NULL AND replay_operation_id=operation_id)),
    ${proposalForeignKey}, ${memberForeignKey},
    FOREIGN KEY(claim_id,tenant_id,database_name)
      REFERENCES source_revision_claims(claim_id,tenant_id,database_name),
    FOREIGN KEY(claim_id,tenant_id,database_name,winning_operation_id)
      REFERENCES source_revision_claims(claim_id,tenant_id,database_name,winning_operation_id),
    FOREIGN KEY(replay_operation_id,tenant_id,database_name,batch_id,member_index)
      REFERENCES source_claim_replay_receipts(operation_id,tenant_id,database_name,batch_id,member_index)
  )`,
};

export const tenantSourceRevisionClaimsMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        for (const [table, definition] of Object.entries(
          SOURCE_ADMISSION_TABLES,
        )) {
          await sql.raw(definition).execute(trx);
          await sql`CREATE TRIGGER ${sql.id(`${table}_immutable`)} BEFORE UPDATE ON ${sql.id(table)}
          BEGIN SELECT RAISE(ABORT,'Source admission history is immutable'); END`.execute(
            trx,
          );
        }
        await sql`CREATE INDEX source_admission_conflicts_claim ON source_admission_conflicts(tenant_id,database_name,claim_id)`.execute(
          trx,
        );
      });
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const tables = Object.keys(SOURCE_ADMISSION_TABLES).reverse();
        for (const table of tables) {
          const state = await sql<{
            captured: number;
          }>`SELECT EXISTS(SELECT 1 FROM ${sql.id(table)}) AS captured`.execute(
            trx,
          );
          if (state.rows[0]?.captured !== 0)
            throw new Error("Cannot remove source admission history");
        }
        for (const table of tables)
          await sql`DROP TABLE ${sql.id(table)}`.execute(trx);
      });
  },
};
