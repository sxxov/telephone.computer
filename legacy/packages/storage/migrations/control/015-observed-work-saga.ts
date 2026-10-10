import { sql, type Kysely, type Migration, type Transaction } from "kysely";

const ownerWork = `owner_tenant_id TEXT NOT NULL CHECK(length(CAST(owner_tenant_id AS BLOB)) BETWEEN 1 AND 1024),
  work_key TEXT NOT NULL CHECK(length(work_key)=64 AND work_key NOT GLOB '*[^0-9a-f]*')`;
const requestingGroup = `group_id TEXT NOT NULL CHECK(length(CAST(group_id AS BLOB)) BETWEEN 1 AND 1024),
  assignment_id TEXT NOT NULL CHECK(length(CAST(assignment_id AS BLOB)) BETWEEN 1 AND 1024),
  assignment_epoch INTEGER NOT NULL CHECK(typeof(assignment_epoch)='integer' AND assignment_epoch BETWEEN 0 AND 9007199254740991),
  access_revision INTEGER NOT NULL CHECK(typeof(access_revision)='integer' AND access_revision BETWEEN 0 AND 9007199254740991),
  rule_revision INTEGER NOT NULL CHECK(typeof(rule_revision)='integer' AND rule_revision BETWEEN 0 AND 9007199254740991)`;

export const OBSERVED_SAGA_TABLES = {
  first_funding_claims: `CREATE TABLE first_funding_claims (
    claim_id TEXT NOT NULL PRIMARY KEY CHECK(length(claim_id)=64 AND claim_id NOT GLOB '*[^0-9a-f]*'),
    ${ownerWork}, ${requestingGroup},
    owner_connection_id TEXT NOT NULL CHECK(length(CAST(owner_connection_id AS BLOB)) BETWEEN 1 AND 1024),
    chat_key TEXT NOT NULL CHECK(length(CAST(chat_key AS BLOB)) BETWEEN 1 AND 4096),
    request_operation_id TEXT NOT NULL CHECK(length(CAST(request_operation_id AS BLOB)) BETWEEN 1 AND 1024),
    reservation_id TEXT NOT NULL CHECK(length(CAST(reservation_id AS BLOB)) BETWEEN 1 AND 1024),
    resource_payload TEXT NOT NULL CHECK(length(CAST(resource_payload AS BLOB)) BETWEEN 1 AND 4096),
    worker_fence INTEGER NOT NULL CHECK(typeof(worker_fence)='integer' AND worker_fence BETWEEN 1 AND 9007199254740991),
    created_at TEXT NOT NULL CHECK(length(CAST(created_at AS BLOB))=24 AND created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
    UNIQUE(owner_tenant_id,work_key), UNIQUE(claim_id,owner_tenant_id,work_key)
  )`,
  group_work_attempts: `CREATE TABLE group_work_attempts (
    attempt_id TEXT NOT NULL PRIMARY KEY CHECK(length(attempt_id)=64 AND attempt_id NOT GLOB '*[^0-9a-f]*'),
    ${ownerWork}, ${requestingGroup},
    funding_claim_id TEXT NOT NULL,
    target_key TEXT NOT NULL CHECK(length(CAST(target_key AS BLOB)) BETWEEN 1 AND 2048),
    cache_revision INTEGER NOT NULL CHECK(typeof(cache_revision)='integer' AND cache_revision BETWEEN 0 AND 9007199254740991),
    source_cache_revision INTEGER NOT NULL CHECK(typeof(source_cache_revision)='integer' AND source_cache_revision BETWEEN 0 AND 9007199254740991),
    source_revision TEXT NOT NULL CHECK(length(CAST(source_revision AS BLOB)) BETWEEN 1 AND 1024),
    context_revision TEXT NOT NULL CHECK(length(CAST(context_revision AS BLOB)) BETWEEN 1 AND 1024),
    memory_revision TEXT NOT NULL CHECK(length(CAST(memory_revision AS BLOB)) BETWEEN 1 AND 1024),
    model_revision TEXT NOT NULL CHECK(length(CAST(model_revision AS BLOB)) BETWEEN 1 AND 1024),
    prompt_revision TEXT NOT NULL CHECK(length(CAST(prompt_revision AS BLOB)) BETWEEN 1 AND 1024),
    reply_language TEXT NOT NULL CHECK(length(CAST(reply_language AS BLOB)) BETWEEN 1 AND 64),
    provider TEXT CHECK(provider IS NULL OR provider='openai'),
    input_digest TEXT NOT NULL CHECK(length(input_digest)=64 AND input_digest NOT GLOB '*[^0-9a-f]*'),
    reserved_at TEXT NOT NULL CHECK(length(CAST(reserved_at AS BLOB))=24 AND reserved_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'), deadline_at TEXT NOT NULL CHECK(length(CAST(deadline_at AS BLOB))=24 AND deadline_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z' AND deadline_at>reserved_at),
    state TEXT NOT NULL CHECK(state IN ('reserved','known','unknown','failed','not_requested')),
    input_tokens INTEGER, output_tokens INTEGER, total_tokens INTEGER,
    result_kind TEXT CHECK(result_kind IS NULL OR length(CAST(result_kind AS BLOB)) BETWEEN 1 AND 64),
    settled_at TEXT CHECK(settled_at IS NULL OR (length(CAST(settled_at AS BLOB))=24 AND settled_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z')),
    UNIQUE(owner_tenant_id,work_key,group_id,assignment_id,assignment_epoch,access_revision,rule_revision,cache_revision,source_cache_revision,input_digest),
    FOREIGN KEY(funding_claim_id,owner_tenant_id,work_key) REFERENCES first_funding_claims(claim_id,owner_tenant_id,work_key),
    CHECK((provider IS NULL AND state='not_requested' AND result_kind='no_suggestion') OR
      (provider IS NOT NULL AND provider='openai' AND state<>'not_requested')),
    CHECK((state='reserved' AND settled_at IS NULL AND result_kind IS NULL) OR
      (state<>'reserved' AND settled_at IS NOT NULL AND result_kind IS NOT NULL)),
    CHECK((state='known' AND typeof(input_tokens)='integer' AND input_tokens BETWEEN 0 AND 9007199254740991
      AND typeof(output_tokens)='integer' AND output_tokens BETWEEN 0 AND 9007199254740991
      AND typeof(total_tokens)='integer' AND total_tokens BETWEEN 0 AND 9007199254740991
      AND input_tokens+output_tokens=total_tokens) OR
      (state<>'known' AND input_tokens IS NULL AND output_tokens IS NULL AND total_tokens IS NULL))
  )`,
  group_suggestion_receipts: `CREATE TABLE group_suggestion_receipts (
    receipt_id TEXT NOT NULL PRIMARY KEY CHECK(length(receipt_id)=64 AND receipt_id NOT GLOB '*[^0-9a-f]*'),
    attempt_id TEXT NOT NULL UNIQUE REFERENCES group_work_attempts(attempt_id),
    disposition TEXT NOT NULL CHECK(disposition IN ('published','no_suggestion')),
    publication_id TEXT CHECK(publication_id IS NULL OR length(CAST(publication_id AS BLOB)) BETWEEN 1 AND 1024),
    slot_generation INTEGER,
    result_digest TEXT NOT NULL CHECK(length(result_digest)=64 AND result_digest NOT GLOB '*[^0-9a-f]*'),
    created_at TEXT NOT NULL CHECK(length(CAST(created_at AS BLOB))=24 AND created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
    CHECK((disposition='published' AND publication_id IS NOT NULL AND typeof(slot_generation)='integer' AND slot_generation BETWEEN 1 AND 9007199254740991) OR
      (disposition='no_suggestion' AND publication_id IS NULL AND slot_generation IS NULL))
  )`,
  batch_terminal_acceptances: `CREATE TABLE batch_terminal_acceptances (
    acceptance_id TEXT NOT NULL PRIMARY KEY CHECK(length(acceptance_id)=64 AND acceptance_id NOT GLOB '*[^0-9a-f]*'),
    owner_tenant_id TEXT NOT NULL CHECK(length(CAST(owner_tenant_id AS BLOB)) BETWEEN 1 AND 1024),
    database_name TEXT NOT NULL CHECK(length(CAST(database_name AS BLOB)) BETWEEN 1 AND 64),
    batch_id TEXT NOT NULL CHECK(length(CAST(batch_id AS BLOB)) BETWEEN 1 AND 1024),
    candidate_id TEXT NOT NULL CHECK(length(candidate_id)=64 AND candidate_id NOT GLOB '*[^0-9a-f]*'),
    candidate_digest TEXT NOT NULL CHECK(length(candidate_digest)=64 AND candidate_digest NOT GLOB '*[^0-9a-f]*'),
    acceptance_digest TEXT NOT NULL CHECK(length(acceptance_digest)=64 AND acceptance_digest NOT GLOB '*[^0-9a-f]*'),
    registration_id TEXT NOT NULL CHECK(length(CAST(registration_id AS BLOB)) BETWEEN 1 AND 1024),
    source_link_id TEXT NOT NULL CHECK(length(CAST(source_link_id AS BLOB)) BETWEEN 1 AND 1024),
    owner_connection_id TEXT NOT NULL CHECK(length(CAST(owner_connection_id AS BLOB)) BETWEEN 1 AND 1024),
    local_connection_id TEXT NOT NULL CHECK(length(local_connection_id)=48 AND local_connection_id NOT GLOB '*[^0-9a-f]*'),
    connection_generation TEXT NOT NULL CHECK(length(connection_generation)=48 AND connection_generation NOT GLOB '*[^0-9a-f]*'),
    link_epoch TEXT NOT NULL CHECK(length(link_epoch)=48 AND link_epoch NOT GLOB '*[^0-9a-f]*'),
    ${requestingGroup},
    source_cache_revision INTEGER NOT NULL CHECK(typeof(source_cache_revision)='integer' AND source_cache_revision BETWEEN 0 AND 9007199254740991),
    reservation_id TEXT NOT NULL CHECK(length(CAST(reservation_id AS BLOB)) BETWEEN 1 AND 1024),
    resource_payload TEXT NOT NULL CHECK(length(CAST(resource_payload AS BLOB)) BETWEEN 1 AND 4096),
    worker_fence INTEGER NOT NULL CHECK(typeof(worker_fence)='integer' AND worker_fence BETWEEN 1 AND 9007199254740991),
    terminal_payload TEXT NOT NULL CHECK(length(CAST(terminal_payload AS BLOB)) BETWEEN 1 AND 4096),
    accepted_at TEXT NOT NULL CHECK(length(CAST(accepted_at AS BLOB))=24 AND accepted_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
    UNIQUE(owner_tenant_id,batch_id)
  )`,
};

export const GROUP_ATTEMPT_SETTLEMENT_TRIGGER = `CREATE TRIGGER "group_work_attempts_settlement" BEFORE UPDATE ON "group_work_attempts"
  WHEN OLD.state<>'reserved' OR NEW.state='reserved' OR
  NEW.attempt_id IS NOT OLD.attempt_id OR NEW.owner_tenant_id IS NOT OLD.owner_tenant_id OR NEW.work_key IS NOT OLD.work_key OR
  NEW.group_id IS NOT OLD.group_id OR NEW.assignment_id IS NOT OLD.assignment_id OR
  NEW.assignment_epoch IS NOT OLD.assignment_epoch OR NEW.access_revision IS NOT OLD.access_revision OR
  NEW.rule_revision IS NOT OLD.rule_revision OR NEW.funding_claim_id IS NOT OLD.funding_claim_id OR
  NEW.target_key IS NOT OLD.target_key OR NEW.cache_revision IS NOT OLD.cache_revision OR
  NEW.source_cache_revision IS NOT OLD.source_cache_revision OR NEW.source_revision IS NOT OLD.source_revision OR
  NEW.context_revision IS NOT OLD.context_revision OR NEW.memory_revision IS NOT OLD.memory_revision OR
  NEW.model_revision IS NOT OLD.model_revision OR NEW.prompt_revision IS NOT OLD.prompt_revision OR
  NEW.reply_language IS NOT OLD.reply_language OR NEW.provider IS NOT OLD.provider OR NEW.input_digest IS NOT OLD.input_digest OR
  NEW.reserved_at IS NOT OLD.reserved_at OR NEW.deadline_at IS NOT OLD.deadline_at
  BEGIN SELECT RAISE(ABORT,'Observed attempt permits one exact settlement'); END`;

export const controlObservedWorkMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const integrity = await sql`PRAGMA foreign_key_check`.execute(trx);
        if (integrity.rows.length !== 0)
          throw new Error("Observed work requires valid control foreign keys");
        for (const [table, definition] of Object.entries(
          OBSERVED_SAGA_TABLES,
        )) {
          await sql.raw(definition).execute(trx);
          if (table !== "group_work_attempts")
            await sql`CREATE TRIGGER ${sql.id(`${table}_immutable`)} BEFORE UPDATE ON ${sql.id(table)}
            BEGIN SELECT RAISE(ABORT,'Observed saga history is immutable'); END`.execute(
              trx,
            );
        }
        await sql.raw(GROUP_ATTEMPT_SETTLEMENT_TRIGGER).execute(trx);
      });
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const tables = Object.keys(OBSERVED_SAGA_TABLES).reverse();
        for (const table of tables) {
          const state = await sql<{
            captured: number;
          }>`SELECT EXISTS(SELECT 1 FROM ${sql.id(table)}) AS captured`.execute(
            trx,
          );
          if (state.rows[0]?.captured !== 0)
            throw new Error("Cannot remove observed saga history");
        }
        for (const table of tables)
          await sql`DROP TABLE ${sql.id(table)}`.execute(trx);
      });
  },
};
