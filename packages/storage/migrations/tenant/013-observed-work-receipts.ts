import { sql, type Kysely, type Migration, type Transaction } from "kysely";

const owner = `tenant_id TEXT NOT NULL CHECK(length(CAST(tenant_id AS BLOB)) BETWEEN 1 AND 1024),
  database_name TEXT NOT NULL CHECK(length(CAST(database_name AS BLOB)) BETWEEN 1 AND 64)`;
const batchMember = `${owner},
  batch_id TEXT NOT NULL CHECK(length(CAST(batch_id AS BLOB)) BETWEEN 1 AND 1024),
  member_index INTEGER NOT NULL CHECK(typeof(member_index)='integer' AND member_index BETWEEN 0 AND 99)`;
const memberForeignKey = `FOREIGN KEY(tenant_id,database_name,batch_id,member_index)
  REFERENCES received_batch_members(tenant_id,database_name,batch_id,member_index)`;
const attemptUsage = `state TEXT NOT NULL CHECK(state IN ('reserved','known','unknown','failed')),
  input_tokens INTEGER, output_tokens INTEGER, total_tokens INTEGER,
  result_kind TEXT CHECK(result_kind IS NULL OR length(CAST(result_kind AS BLOB)) BETWEEN 1 AND 64),
  settled_at TEXT CHECK(settled_at IS NULL OR (length(CAST(settled_at AS BLOB))=24 AND settled_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z')),
  CHECK((state='reserved' AND settled_at IS NULL AND result_kind IS NULL) OR
    (state<>'reserved' AND settled_at IS NOT NULL AND result_kind IS NOT NULL)),
  CHECK((state='known' AND typeof(input_tokens)='integer' AND input_tokens BETWEEN 0 AND 9007199254740991
    AND typeof(output_tokens)='integer' AND output_tokens BETWEEN 0 AND 9007199254740991
    AND typeof(total_tokens)='integer' AND total_tokens BETWEEN 0 AND 9007199254740991
    AND input_tokens+output_tokens=total_tokens) OR
    (state<>'known' AND input_tokens IS NULL AND output_tokens IS NULL AND total_tokens IS NULL))`;
const attemptIdentity = `attempt_id TEXT NOT NULL PRIMARY KEY CHECK(length(attempt_id)=64 AND attempt_id NOT GLOB '*[^0-9a-f]*'),
  work_key TEXT NOT NULL REFERENCES extraction_work_seals(work_key),
  attempt_ordinal INTEGER NOT NULL CHECK(typeof(attempt_ordinal)='integer' AND attempt_ordinal=1),
  funding_claim_id TEXT NOT NULL CHECK(length(funding_claim_id)=64 AND funding_claim_id NOT GLOB '*[^0-9a-f]*'),
  provider TEXT NOT NULL CHECK(provider='openai'),
  model_revision TEXT NOT NULL CHECK(length(CAST(model_revision AS BLOB)) BETWEEN 1 AND 1024),
  prompt_revision TEXT NOT NULL CHECK(length(CAST(prompt_revision AS BLOB)) BETWEEN 1 AND 1024),
  input_digest TEXT NOT NULL CHECK(length(input_digest)=64 AND input_digest NOT GLOB '*[^0-9a-f]*'),
  reserved_at TEXT NOT NULL CHECK(length(CAST(reserved_at AS BLOB))=24 AND reserved_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'), deadline_at TEXT NOT NULL CHECK(length(CAST(deadline_at AS BLOB))=24 AND deadline_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z' AND deadline_at>reserved_at)`;

export const OBSERVED_WORK_TABLES = {
  observed_snapshots: `CREATE TABLE observed_snapshots (
    snapshot_id TEXT NOT NULL PRIMARY KEY CHECK(length(snapshot_id)=64 AND snapshot_id NOT GLOB '*[^0-9a-f]*'),
    ${owner},
    owner_connection_id TEXT NOT NULL CHECK(length(CAST(owner_connection_id AS BLOB)) BETWEEN 1 AND 1024),
    link_epoch TEXT NOT NULL CHECK(length(link_epoch)=48 AND link_epoch NOT GLOB '*[^0-9a-f]*'),
    chat_key TEXT NOT NULL CHECK(length(CAST(chat_key AS BLOB)) BETWEEN 1 AND 4096),
    source_day TEXT NOT NULL CHECK(length(source_day)=10 AND source_day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    scope_id TEXT NOT NULL CHECK(length(scope_id) BETWEEN 1 AND 19),
    window_id TEXT NOT NULL CHECK(length(window_id) BETWEEN 1 AND 19),
    window_identity_digest TEXT NOT NULL CHECK(length(window_identity_digest)=64 AND window_identity_digest NOT GLOB '*[^0-9a-f]*'),
    batch_id TEXT NOT NULL,
    body_sha256 TEXT NOT NULL CHECK(length(body_sha256)=64 AND body_sha256 NOT GLOB '*[^0-9a-f]*'),
    member_count INTEGER NOT NULL CHECK(typeof(member_count)='integer' AND member_count BETWEEN 1 AND 100),
    member_digest TEXT NOT NULL CHECK(length(member_digest)=64 AND member_digest NOT GLOB '*[^0-9a-f]*'),
    source_head_digest TEXT NOT NULL CHECK(length(source_head_digest)=64 AND source_head_digest NOT GLOB '*[^0-9a-f]*'),
    context_proof_payload TEXT NOT NULL CHECK(length(CAST(context_proof_payload AS BLOB)) BETWEEN 1 AND 4096),
    created_at TEXT NOT NULL CHECK(length(CAST(created_at AS BLOB))=24 AND created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
    UNIQUE(snapshot_id,tenant_id,database_name,batch_id),
    FOREIGN KEY(tenant_id,database_name,batch_id) REFERENCES received_batches(tenant_id,database_name,batch_id)
  )`,
  observed_snapshot_members: `CREATE TABLE observed_snapshot_members (
    snapshot_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL CHECK(typeof(ordinal)='integer' AND ordinal BETWEEN 0 AND 99),
    ${batchMember},
    item_disposition TEXT NOT NULL CHECK(item_disposition IN ('admitted','unsupported','unavailable')),
    PRIMARY KEY(snapshot_id,ordinal),
    UNIQUE(snapshot_id,batch_id,member_index),
    UNIQUE(snapshot_id,ordinal,item_disposition,tenant_id,database_name,batch_id,member_index),
    FOREIGN KEY(snapshot_id,tenant_id,database_name,batch_id)
      REFERENCES observed_snapshots(snapshot_id,tenant_id,database_name,batch_id),
    ${memberForeignKey}
  )`,
  observed_snapshot_admitted_sources: `CREATE TABLE observed_snapshot_admitted_sources (
    snapshot_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
    item_disposition TEXT NOT NULL CHECK(item_disposition='admitted'),
    ${batchMember},
    operation_id TEXT NOT NULL,
    claim_id TEXT NOT NULL,
    winning_operation_id TEXT NOT NULL,
    source_ref_id TEXT NOT NULL,
    message_key TEXT NOT NULL CHECK(length(CAST(message_key AS BLOB)) BETWEEN 1 AND 8192),
    semantic_digest TEXT NOT NULL CHECK(length(semantic_digest)=64 AND semantic_digest NOT GLOB '*[^0-9a-f]*'),
    parent_generation INTEGER NOT NULL CHECK(typeof(parent_generation)='integer' AND parent_generation BETWEEN 1 AND 9007199254740991),
    original_message_at_exact TEXT NOT NULL CHECK(length(original_message_at_exact)=30),
    PRIMARY KEY(snapshot_id,ordinal),
    UNIQUE(snapshot_id,ordinal,tenant_id,database_name,batch_id,member_index),
    FOREIGN KEY(snapshot_id,ordinal,item_disposition,tenant_id,database_name,batch_id,member_index)
      REFERENCES observed_snapshot_members(snapshot_id,ordinal,item_disposition,tenant_id,database_name,batch_id,member_index),
    FOREIGN KEY(snapshot_id,tenant_id,database_name,batch_id) REFERENCES observed_snapshots(snapshot_id,tenant_id,database_name,batch_id),
    FOREIGN KEY(operation_id,tenant_id,database_name,batch_id,member_index)
      REFERENCES source_admission_proposals(operation_id,tenant_id,database_name,batch_id,member_index),
    FOREIGN KEY(claim_id,tenant_id,database_name,winning_operation_id,source_ref_id,parent_generation,semantic_digest)
      REFERENCES source_revision_claims(claim_id,tenant_id,database_name,winning_operation_id,source_ref_id,parent_generation,semantic_digest),
    FOREIGN KEY(operation_id,tenant_id,database_name,batch_id,member_index,claim_id)
      REFERENCES source_admission_observations(operation_id,tenant_id,database_name,batch_id,member_index,claim_id),
    FOREIGN KEY(message_key,source_ref_id) REFERENCES source_refs(message_key,id)
  )`,
  observed_snapshot_gaps: `CREATE TABLE observed_snapshot_gaps (
    snapshot_id TEXT NOT NULL REFERENCES observed_snapshots(snapshot_id),
    gap_ordinal INTEGER NOT NULL CHECK(typeof(gap_ordinal)='integer' AND gap_ordinal BETWEEN 0 AND 99),
    member_ordinal INTEGER,
    reason TEXT NOT NULL CHECK(reason IN ('unsupported','unavailable','over_budget','missing_part','missing_context')),
    blocks_job INTEGER NOT NULL CHECK(blocks_job IN (0,1)),
    PRIMARY KEY(snapshot_id,gap_ordinal),
    FOREIGN KEY(snapshot_id,member_ordinal) REFERENCES observed_snapshot_members(snapshot_id,ordinal)
  )`,
  extraction_work_seals: `CREATE TABLE extraction_work_seals (
    work_key TEXT NOT NULL PRIMARY KEY CHECK(length(work_key)=64 AND work_key NOT GLOB '*[^0-9a-f]*'),
    base_key TEXT NOT NULL UNIQUE CHECK(length(base_key)=64 AND base_key NOT GLOB '*[^0-9a-f]*'),
    ${owner},
    owner_connection_id TEXT NOT NULL CHECK(length(CAST(owner_connection_id AS BLOB)) BETWEEN 1 AND 1024),
    chat_key TEXT NOT NULL CHECK(length(CAST(chat_key AS BLOB)) BETWEEN 1 AND 4096),
    source_start_at TEXT NOT NULL CHECK(length(source_start_at)=24),
    source_end_at TEXT NOT NULL CHECK(length(source_end_at)=24 AND source_end_at>source_start_at),
    time_zone TEXT NOT NULL CHECK(time_zone='UTC'),
    source_set_digest TEXT NOT NULL CHECK(length(source_set_digest)=64 AND source_set_digest NOT GLOB '*[^0-9a-f]*'),
    context_material_digest TEXT NOT NULL CHECK(length(context_material_digest)=64 AND context_material_digest NOT GLOB '*[^0-9a-f]*'),
    prior_head_digest TEXT NOT NULL CHECK(length(prior_head_digest)=64 AND prior_head_digest NOT GLOB '*[^0-9a-f]*'),
    model_revision TEXT NOT NULL CHECK(length(CAST(model_revision AS BLOB)) BETWEEN 1 AND 1024),
    prompt_revision TEXT NOT NULL CHECK(length(CAST(prompt_revision AS BLOB)) BETWEEN 1 AND 1024),
    extraction_version TEXT NOT NULL CHECK(length(CAST(extraction_version AS BLOB)) BETWEEN 1 AND 1024),
    created_at TEXT NOT NULL CHECK(length(CAST(created_at AS BLOB))=24 AND created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
    UNIQUE(work_key,tenant_id,database_name)
  )`,
  extraction_work_sources: `CREATE TABLE extraction_work_sources (
    work_key TEXT NOT NULL REFERENCES extraction_work_seals(work_key),
    ordinal INTEGER NOT NULL CHECK(typeof(ordinal)='integer' AND ordinal BETWEEN 0 AND 99),
    source_ref_id TEXT NOT NULL,
    message_key TEXT NOT NULL CHECK(length(CAST(message_key AS BLOB)) BETWEEN 1 AND 8192),
    parent_generation INTEGER NOT NULL CHECK(typeof(parent_generation)='integer' AND parent_generation BETWEEN 1 AND 9007199254740991),
    revision_id TEXT CHECK(revision_id IS NULL OR length(CAST(revision_id AS BLOB)) BETWEEN 1 AND 1024),
    normalized_content_digest TEXT NOT NULL CHECK(length(normalized_content_digest)=64 AND normalized_content_digest NOT GLOB '*[^0-9a-f]*'),
    role TEXT NOT NULL CHECK(role IN ('source','context')),
    PRIMARY KEY(work_key,ordinal), UNIQUE(work_key,source_ref_id,role),
    FOREIGN KEY(message_key,source_ref_id) REFERENCES source_refs(message_key,id)
  )`,
  extraction_work_heads: `CREATE TABLE extraction_work_heads (
    work_key TEXT NOT NULL REFERENCES extraction_work_seals(work_key),
    ordinal INTEGER NOT NULL CHECK(typeof(ordinal)='integer' AND ordinal BETWEEN 0 AND 199),
    kind TEXT NOT NULL CHECK(kind IN ('memory','calendar')),
    head_id TEXT NOT NULL CHECK(length(CAST(head_id AS BLOB)) BETWEEN 1 AND 1024),
    memory_id TEXT REFERENCES memory_events(id), calendar_id TEXT REFERENCES calendar_entries(id),
    head_digest TEXT NOT NULL CHECK(length(head_digest)=64 AND head_digest NOT GLOB '*[^0-9a-f]*'),
    PRIMARY KEY(work_key,ordinal), UNIQUE(work_key,kind,head_id),
    CHECK((kind='memory' AND memory_id=head_id AND memory_id IS NOT NULL AND calendar_id IS NULL) OR
      (kind='calendar' AND calendar_id=head_id AND calendar_id IS NOT NULL AND memory_id IS NULL))
  )`,
  snapshot_work_uses: `CREATE TABLE snapshot_work_uses (
    ${batchMember},
    snapshot_id TEXT NOT NULL,
    snapshot_ordinal INTEGER NOT NULL,
    work_key TEXT NOT NULL,
    PRIMARY KEY(tenant_id,database_name,batch_id,member_index),
    FOREIGN KEY(snapshot_id,snapshot_ordinal,tenant_id,database_name,batch_id,member_index)
      REFERENCES observed_snapshot_admitted_sources(snapshot_id,ordinal,tenant_id,database_name,batch_id,member_index),
    FOREIGN KEY(snapshot_id,tenant_id,database_name,batch_id) REFERENCES observed_snapshots(snapshot_id,tenant_id,database_name,batch_id),
    FOREIGN KEY(work_key,tenant_id,database_name) REFERENCES extraction_work_seals(work_key,tenant_id,database_name),
    ${memberForeignKey}
  )`,
  extraction_attempts: `CREATE TABLE extraction_attempts (
    ${attemptIdentity}, ${attemptUsage}, UNIQUE(work_key,attempt_id), UNIQUE(work_key,attempt_ordinal)
  )`,
  extraction_outcomes: `CREATE TABLE extraction_outcomes (
    work_key TEXT NOT NULL PRIMARY KEY REFERENCES extraction_work_seals(work_key),
    attempt_id TEXT NOT NULL UNIQUE,
    disposition TEXT NOT NULL CHECK(disposition IN ('memory','no_candidate')),
    parsed_result_digest TEXT NOT NULL CHECK(length(parsed_result_digest)=64 AND parsed_result_digest NOT GLOB '*[^0-9a-f]*'),
    processing_receipt_id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL CHECK(length(CAST(created_at AS BLOB))=24 AND created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
    FOREIGN KEY(work_key,attempt_id) REFERENCES extraction_attempts(work_key,attempt_id),
    FOREIGN KEY(processing_receipt_id,work_key,disposition) REFERENCES processing_receipts(receipt_id,job_key,outcome)
  )`,
  classification_attempts: `CREATE TABLE classification_attempts (
    ${attemptIdentity},
    source_ref_id TEXT NOT NULL REFERENCES source_refs(id),
    classification_revision TEXT NOT NULL CHECK(length(CAST(classification_revision AS BLOB)) BETWEEN 1 AND 1024),
    ${attemptUsage},
    UNIQUE(work_key,attempt_id),
    UNIQUE(source_ref_id,classification_revision,model_revision,prompt_revision,input_digest,attempt_ordinal),
    UNIQUE(attempt_id,source_ref_id,classification_revision,model_revision,prompt_revision,input_digest)
  )`,
  classification_receipts: `CREATE TABLE classification_receipts (
    receipt_id TEXT NOT NULL PRIMARY KEY CHECK(length(receipt_id)=64 AND receipt_id NOT GLOB '*[^0-9a-f]*'),
    source_ref_id TEXT NOT NULL,
    classification_revision TEXT NOT NULL,
    model_revision TEXT NOT NULL,
    prompt_revision TEXT NOT NULL,
    input_digest TEXT NOT NULL CHECK(length(input_digest)=64 AND input_digest NOT GLOB '*[^0-9a-f]*'),
    replyable INTEGER NOT NULL CHECK(replyable IN (0,1)),
    output_digest TEXT NOT NULL CHECK(length(output_digest)=64 AND output_digest NOT GLOB '*[^0-9a-f]*'),
    attempt_id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL CHECK(length(CAST(created_at AS BLOB))=24 AND created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
    UNIQUE(source_ref_id,classification_revision,model_revision,prompt_revision,input_digest),
    FOREIGN KEY(attempt_id,source_ref_id,classification_revision,model_revision,prompt_revision,input_digest)
      REFERENCES classification_attempts(attempt_id,source_ref_id,classification_revision,model_revision,prompt_revision,input_digest)
  )`,
  observation_terminals: `CREATE TABLE observation_terminals (
    terminal_id TEXT NOT NULL PRIMARY KEY CHECK(length(terminal_id)=64 AND terminal_id NOT GLOB '*[^0-9a-f]*'),
    ${batchMember},
    work_key TEXT NOT NULL REFERENCES extraction_outcomes(work_key),
    classification_receipt_id TEXT NOT NULL REFERENCES classification_receipts(receipt_id),
    group_receipt_id TEXT NOT NULL CHECK(length(group_receipt_id)=64 AND group_receipt_id NOT GLOB '*[^0-9a-f]*'),
    disposition TEXT NOT NULL CHECK(disposition IN ('published','no_suggestion')),
    terminal_digest TEXT NOT NULL CHECK(length(terminal_digest)=64 AND terminal_digest NOT GLOB '*[^0-9a-f]*'),
    created_at TEXT NOT NULL CHECK(length(CAST(created_at AS BLOB))=24 AND created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
    UNIQUE(tenant_id,database_name,batch_id,member_index),
    ${memberForeignKey},
    FOREIGN KEY(tenant_id,database_name,batch_id,member_index) REFERENCES snapshot_work_uses(tenant_id,database_name,batch_id,member_index)
  )`,
  batch_terminals: `CREATE TABLE batch_terminals (
    candidate_id TEXT NOT NULL PRIMARY KEY CHECK(length(candidate_id)=64 AND candidate_id NOT GLOB '*[^0-9a-f]*'),
    ${owner}, batch_id TEXT NOT NULL,
    snapshot_id TEXT NOT NULL,
    candidate_digest TEXT NOT NULL CHECK(length(candidate_digest)=64 AND candidate_digest NOT GLOB '*[^0-9a-f]*'),
    member_digest TEXT NOT NULL CHECK(length(member_digest)=64 AND member_digest NOT GLOB '*[^0-9a-f]*'),
    member_count INTEGER NOT NULL CHECK(typeof(member_count)='integer' AND member_count BETWEEN 1 AND 100),
    created_at TEXT NOT NULL CHECK(length(CAST(created_at AS BLOB))=24 AND created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
    UNIQUE(tenant_id,database_name,batch_id),
    FOREIGN KEY(snapshot_id,tenant_id,database_name,batch_id) REFERENCES observed_snapshots(snapshot_id,tenant_id,database_name,batch_id),
    FOREIGN KEY(tenant_id,database_name,batch_id) REFERENCES received_batches(tenant_id,database_name,batch_id)
  )`,
};

export const OBSERVED_ATTEMPT_TRIGGERS = {
  extraction_attempts: `CREATE TRIGGER "extraction_attempts_settlement" BEFORE UPDATE ON "extraction_attempts"
    WHEN OLD.state<>'reserved' OR NEW.state='reserved' OR
    NEW.attempt_id IS NOT OLD.attempt_id OR NEW.work_key IS NOT OLD.work_key OR
    NEW.attempt_ordinal IS NOT OLD.attempt_ordinal OR NEW.funding_claim_id IS NOT OLD.funding_claim_id OR
    NEW.provider IS NOT OLD.provider OR NEW.model_revision IS NOT OLD.model_revision OR
    NEW.prompt_revision IS NOT OLD.prompt_revision OR NEW.input_digest IS NOT OLD.input_digest OR
    NEW.reserved_at IS NOT OLD.reserved_at OR NEW.deadline_at IS NOT OLD.deadline_at
    BEGIN SELECT RAISE(ABORT,'Observed attempt permits one exact settlement'); END`,
  classification_attempts: `CREATE TRIGGER "classification_attempts_settlement" BEFORE UPDATE ON "classification_attempts"
    WHEN OLD.state<>'reserved' OR NEW.state='reserved' OR
    NEW.attempt_id IS NOT OLD.attempt_id OR NEW.work_key IS NOT OLD.work_key OR
    NEW.attempt_ordinal IS NOT OLD.attempt_ordinal OR NEW.funding_claim_id IS NOT OLD.funding_claim_id OR
    NEW.provider IS NOT OLD.provider OR NEW.model_revision IS NOT OLD.model_revision OR
    NEW.prompt_revision IS NOT OLD.prompt_revision OR NEW.input_digest IS NOT OLD.input_digest OR
    NEW.source_ref_id IS NOT OLD.source_ref_id OR NEW.classification_revision IS NOT OLD.classification_revision OR
    NEW.reserved_at IS NOT OLD.reserved_at OR NEW.deadline_at IS NOT OLD.deadline_at
    BEGIN SELECT RAISE(ABORT,'Observed attempt permits one exact settlement'); END`,
};

export const tenantObservedWorkMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const integrity = await sql`PRAGMA foreign_key_check`.execute(trx);
        if (integrity.rows.length !== 0)
          throw new Error("Observed work requires valid tenant foreign keys");
        await sql`CREATE UNIQUE INDEX source_admission_observations_observed_member ON source_admission_observations(operation_id,tenant_id,database_name,batch_id,member_index,claim_id)`.execute(
          trx,
        );
        await sql`CREATE UNIQUE INDEX processing_receipts_observed_outcome ON processing_receipts(receipt_id,job_key,outcome)`.execute(
          trx,
        );
        for (const [table, definition] of Object.entries(
          OBSERVED_WORK_TABLES,
        )) {
          await sql.raw(definition).execute(trx);
          if (
            table !== "extraction_attempts" &&
            table !== "classification_attempts"
          )
            await sql`CREATE TRIGGER ${sql.id(`${table}_immutable`)} BEFORE UPDATE ON ${sql.id(table)}
            BEGIN SELECT RAISE(ABORT,'Observed work history is immutable'); END`.execute(
              trx,
            );
        }
        for (const definition of Object.values(OBSERVED_ATTEMPT_TRIGGERS))
          await sql.raw(definition).execute(trx);
      });
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const tables = Object.keys(OBSERVED_WORK_TABLES).reverse();
        for (const table of tables) {
          const state = await sql<{
            captured: number;
          }>`SELECT EXISTS(SELECT 1 FROM ${sql.id(table)}) AS captured`.execute(
            trx,
          );
          if (state.rows[0]?.captured !== 0)
            throw new Error("Cannot remove observed work history");
        }
        for (const table of tables)
          await sql`DROP TABLE ${sql.id(table)}`.execute(trx);
        await sql`DROP INDEX processing_receipts_observed_outcome`.execute(trx);
        await sql`DROP INDEX source_admission_observations_observed_member`.execute(
          trx,
        );
      });
  },
};
