import { createHash } from "node:crypto";
import { sql, type Kysely, type Migration, type Transaction } from "kysely";

// Frozen catalog fingerprints are authored from the known 001–015 and 016 DDL.
const PRE_SCHEMA =
  "f749c17865671bb12ca84132450d04911daa35e2a10f8f29b929e00974a0e1f0";
const POST_SCHEMA =
  "b0d11be49a787c81d76bb7273017d11b0b188dc0411cc2b5a0e2f8a288b8b4cb";
const TABLES = [
  {
    name: "ingest_reservations",
    original:
      "CREATE TABLE ingest_reservations (\n        id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 256),\n        tenant_id TEXT NOT NULL UNIQUE REFERENCES tenants(tenant_id),\n        slot_id TEXT NOT NULL UNIQUE REFERENCES ingest_worker_slots(id),\n        resource_payload TEXT NOT NULL CHECK (length(resource_payload) BETWEEN 1 AND 4096),\n        state TEXT NOT NULL CHECK (state IN ('reserving','active','quarantined')),\n        worker_fence INTEGER CHECK (worker_fence BETWEEN 1 AND 9007199254740991),\n        created_at TEXT NOT NULL,\n        expires_at TEXT NOT NULL,\n        activation_receipt TEXT,\n        metadata_count INTEGER NOT NULL DEFAULT 0 CHECK (metadata_count BETWEEN 0 AND 128),\n        CHECK (state<>'active' OR (worker_fence IS NOT NULL AND activation_receipt IS NOT NULL))\n      )",
    replacement:
      "CREATE TABLE ingest_reservations_next (\n        id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 256),\n        tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id),\n        slot_id TEXT NOT NULL REFERENCES ingest_worker_slots(id),\n        resource_payload TEXT NOT NULL CHECK (length(resource_payload) BETWEEN 1 AND 4096),\n        state TEXT NOT NULL CHECK (state IN ('reserving','active','quarantined','retired')),\n        worker_fence INTEGER CHECK (worker_fence BETWEEN 1 AND 9007199254740991),\n        created_at TEXT NOT NULL,\n        expires_at TEXT NOT NULL,\n        activation_receipt TEXT,\n        metadata_count INTEGER NOT NULL DEFAULT 0 CHECK (metadata_count BETWEEN 0 AND 128),\n        CHECK (state<>'active' OR (worker_fence IS NOT NULL AND activation_receipt IS NOT NULL))\n      )",
  },
  {
    name: "ingest_reservation_requests",
    original:
      'CREATE TABLE ingest_reservation_requests (\n        actor_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,\n        operation_id TEXT NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 256),\n        reservation_id TEXT NOT NULL REFERENCES ingest_reservations(id),\n        request_payload TEXT NOT NULL CHECK (length(request_payload) BETWEEN 1 AND 8192),\n        scope_payload TEXT NOT NULL CHECK (length(scope_payload) BETWEEN 1 AND 8192),\n        created_at TEXT NOT NULL,\n        PRIMARY KEY (actor_id,operation_id)\n      )',
    replacement:
      'CREATE TABLE ingest_reservation_requests_next (\n        actor_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,\n        operation_id TEXT NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 256),\n        reservation_id TEXT NOT NULL REFERENCES ingest_reservations_next(id),\n        request_payload TEXT NOT NULL CHECK (length(request_payload) BETWEEN 1 AND 8192),\n        scope_payload TEXT NOT NULL CHECK (length(scope_payload) BETWEEN 1 AND 8192),\n        created_at TEXT NOT NULL,\n        PRIMARY KEY (actor_id,operation_id)\n      )',
  },
  {
    name: "ingest_tickets",
    original:
      "CREATE TABLE ingest_tickets (\n        id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 256),\n        reservation_id TEXT NOT NULL REFERENCES ingest_reservations(id),\n        actor_id TEXT NOT NULL,\n        operation_id TEXT NOT NULL,\n        scope_payload TEXT NOT NULL CHECK (length(scope_payload) BETWEEN 1 AND 8192),\n        ticket_digest TEXT NOT NULL UNIQUE CHECK (length(ticket_digest)=64 AND ticket_digest NOT GLOB '*[^0-9a-f]*'),\n        issued_at TEXT NOT NULL,\n        expires_at TEXT NOT NULL,\n        socket_id TEXT UNIQUE,\n        socket_expires_at TEXT,\n        consumed_at TEXT,\n        UNIQUE (id,reservation_id),\n        FOREIGN KEY (actor_id,operation_id) REFERENCES ingest_reservation_requests(actor_id,operation_id) ON DELETE CASCADE,\n        CHECK ((socket_id IS NULL AND socket_expires_at IS NULL AND consumed_at IS NULL)\n          OR (socket_id IS NOT NULL AND socket_expires_at IS NOT NULL AND consumed_at IS NOT NULL))\n      )",
    replacement:
      "CREATE TABLE ingest_tickets_next (\n        id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 256),\n        reservation_id TEXT NOT NULL REFERENCES ingest_reservations_next(id),\n        actor_id TEXT NOT NULL,\n        operation_id TEXT NOT NULL,\n        scope_payload TEXT NOT NULL CHECK (length(scope_payload) BETWEEN 1 AND 8192),\n        ticket_digest TEXT NOT NULL UNIQUE CHECK (length(ticket_digest)=64 AND ticket_digest NOT GLOB '*[^0-9a-f]*'),\n        issued_at TEXT NOT NULL,\n        expires_at TEXT NOT NULL,\n        socket_id TEXT UNIQUE,\n        socket_expires_at TEXT,\n        consumed_at TEXT,\n        UNIQUE (id,reservation_id),\n        FOREIGN KEY (actor_id,operation_id) REFERENCES ingest_reservation_requests_next(actor_id,operation_id) ON DELETE CASCADE,\n        CHECK ((socket_id IS NULL AND socket_expires_at IS NULL AND consumed_at IS NULL)\n          OR (socket_id IS NOT NULL AND socket_expires_at IS NOT NULL AND consumed_at IS NOT NULL))\n      )",
  },
  {
    name: "ingest_stage_admissions",
    original:
      "CREATE TABLE ingest_stage_admissions (\n        id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 256),\n        reservation_id TEXT NOT NULL REFERENCES ingest_reservations(id),\n        ticket_id TEXT NOT NULL,\n        operation_id TEXT NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 256),\n        declaration_payload TEXT NOT NULL CHECK (length(declaration_payload) BETWEEN 1 AND 16384),\n        grant_payload TEXT NOT NULL CHECK (length(grant_payload) BETWEEN 1 AND 16384),\n        issued_at TEXT NOT NULL,\n        expires_at TEXT NOT NULL,\n        FOREIGN KEY (ticket_id,reservation_id) REFERENCES ingest_tickets(id,reservation_id),\n        UNIQUE (ticket_id,operation_id)\n      )",
    replacement:
      "CREATE TABLE ingest_stage_admissions_next (\n        id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 256),\n        reservation_id TEXT NOT NULL REFERENCES ingest_reservations_next(id),\n        ticket_id TEXT NOT NULL,\n        operation_id TEXT NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 256),\n        declaration_payload TEXT NOT NULL CHECK (length(declaration_payload) BETWEEN 1 AND 16384),\n        grant_payload TEXT NOT NULL CHECK (length(grant_payload) BETWEEN 1 AND 16384),\n        issued_at TEXT NOT NULL,\n        expires_at TEXT NOT NULL,\n        FOREIGN KEY (ticket_id,reservation_id) REFERENCES ingest_tickets_next(id,reservation_id),\n        UNIQUE (ticket_id,operation_id)\n      )",
  },
  {
    name: "ingest_context_usage",
    original:
      "CREATE TABLE ingest_context_usage (\n        reservation_id TEXT NOT NULL PRIMARY KEY REFERENCES ingest_reservations(id),\n        call_count INTEGER NOT NULL DEFAULT 0 CHECK (typeof(call_count)='integer' AND call_count BETWEEN 0 AND 8),\n        reserved_bytes INTEGER NOT NULL DEFAULT 0 CHECK (typeof(reserved_bytes)='integer' AND reserved_bytes=call_count*98304),\n        reserved_ms INTEGER NOT NULL DEFAULT 0 CHECK (typeof(reserved_ms)='integer' AND reserved_ms=call_count*5000)\n      )",
    replacement:
      "CREATE TABLE ingest_context_usage_next (\n        reservation_id TEXT NOT NULL PRIMARY KEY REFERENCES ingest_reservations_next(id),\n        call_count INTEGER NOT NULL DEFAULT 0 CHECK (typeof(call_count)='integer' AND call_count BETWEEN 0 AND 8),\n        reserved_bytes INTEGER NOT NULL DEFAULT 0 CHECK (typeof(reserved_bytes)='integer' AND reserved_bytes=call_count*98304),\n        reserved_ms INTEGER NOT NULL DEFAULT 0 CHECK (typeof(reserved_ms)='integer' AND reserved_ms=call_count*5000)\n      )",
  },
  {
    name: "ingest_context_tickets",
    original:
      "CREATE TABLE ingest_context_tickets (\n        id TEXT NOT NULL PRIMARY KEY CHECK (length(CAST(id AS BLOB)) BETWEEN 1 AND 256),\n        reservation_id TEXT NOT NULL,\n        actor_id TEXT NOT NULL,\n        operation_id TEXT NOT NULL,\n        scope_payload TEXT NOT NULL CHECK (length(CAST(scope_payload AS BLOB)) BETWEEN 1 AND 8192),\n        resource_payload TEXT NOT NULL CHECK (length(CAST(resource_payload AS BLOB)) BETWEEN 1 AND 4096),\n        worker_fence INTEGER NOT NULL CHECK (typeof(worker_fence)='integer' AND worker_fence BETWEEN 1 AND 9007199254740991),\n        ticket_digest TEXT NOT NULL UNIQUE CHECK (length(ticket_digest)=64 AND ticket_digest NOT GLOB '*[^0-9a-f]*'),\n        issued_at TEXT NOT NULL,\n        expires_at TEXT NOT NULL CHECK (expires_at>issued_at),\n        socket_id TEXT UNIQUE,\n        socket_expires_at TEXT,\n        consumed_at TEXT,\n        closed_at TEXT,\n        UNIQUE (id,reservation_id),\n        FOREIGN KEY (actor_id,operation_id,reservation_id)\n          REFERENCES ingest_reservation_requests(actor_id,operation_id,reservation_id) ON DELETE CASCADE,\n        FOREIGN KEY (reservation_id,resource_payload,worker_fence)\n          REFERENCES ingest_reservations(id,resource_payload,worker_fence),\n        CHECK ((socket_id IS NULL AND socket_expires_at IS NULL AND consumed_at IS NULL AND closed_at IS NULL)\n          OR (socket_id IS NOT NULL AND socket_expires_at IS NOT NULL AND consumed_at IS NOT NULL))\n      )",
    replacement:
      "CREATE TABLE ingest_context_tickets_next (\n        id TEXT NOT NULL PRIMARY KEY CHECK (length(CAST(id AS BLOB)) BETWEEN 1 AND 256),\n        reservation_id TEXT NOT NULL,\n        actor_id TEXT NOT NULL,\n        operation_id TEXT NOT NULL,\n        scope_payload TEXT NOT NULL CHECK (length(CAST(scope_payload AS BLOB)) BETWEEN 1 AND 8192),\n        resource_payload TEXT NOT NULL CHECK (length(CAST(resource_payload AS BLOB)) BETWEEN 1 AND 4096),\n        worker_fence INTEGER NOT NULL CHECK (typeof(worker_fence)='integer' AND worker_fence BETWEEN 1 AND 9007199254740991),\n        ticket_digest TEXT NOT NULL UNIQUE CHECK (length(ticket_digest)=64 AND ticket_digest NOT GLOB '*[^0-9a-f]*'),\n        issued_at TEXT NOT NULL,\n        expires_at TEXT NOT NULL CHECK (expires_at>issued_at),\n        socket_id TEXT UNIQUE,\n        socket_expires_at TEXT,\n        consumed_at TEXT,\n        closed_at TEXT,\n        UNIQUE (id,reservation_id),\n        FOREIGN KEY (actor_id,operation_id,reservation_id)\n          REFERENCES ingest_reservation_requests_next(actor_id,operation_id,reservation_id) ON DELETE CASCADE,\n        FOREIGN KEY (reservation_id,resource_payload,worker_fence)\n          REFERENCES ingest_reservations_next(id,resource_payload,worker_fence),\n        CHECK ((socket_id IS NULL AND socket_expires_at IS NULL AND consumed_at IS NULL AND closed_at IS NULL)\n          OR (socket_id IS NOT NULL AND socket_expires_at IS NOT NULL AND consumed_at IS NOT NULL))\n      )",
  },
  {
    name: "ingest_context_calls",
    original:
      "CREATE TABLE ingest_context_calls (\n        call_id TEXT NOT NULL PRIMARY KEY CHECK (length(CAST(call_id AS BLOB)) BETWEEN 1 AND 256),\n        ticket_id TEXT NOT NULL,\n        reservation_id TEXT NOT NULL,\n        ordinal INTEGER NOT NULL CHECK (typeof(ordinal)='integer' AND ordinal BETWEEN 1 AND 8),\n        request_bytes INTEGER NOT NULL CHECK (typeof(request_bytes)='integer' AND request_bytes BETWEEN 1 AND 16384),\n        response_bytes INTEGER NOT NULL CHECK (response_bytes=81920),\n        reserved_ms INTEGER NOT NULL CHECK (reserved_ms=5000),\n        authorized_at TEXT NOT NULL,\n        expires_at TEXT NOT NULL CHECK (expires_at>authorized_at),\n        state TEXT NOT NULL CHECK (state IN ('authorized','settled','cancelled','expired')),\n        terminal_at TEXT,\n        UNIQUE (reservation_id,call_id),\n        UNIQUE (reservation_id,ordinal),\n        FOREIGN KEY (ticket_id,reservation_id) REFERENCES ingest_context_tickets(id,reservation_id) ON DELETE CASCADE,\n        CHECK ((state='authorized' AND terminal_at IS NULL) OR (state<>'authorized' AND terminal_at IS NOT NULL))\n      )",
    replacement:
      "CREATE TABLE ingest_context_calls_next (\n        call_id TEXT NOT NULL PRIMARY KEY CHECK (length(CAST(call_id AS BLOB)) BETWEEN 1 AND 256),\n        ticket_id TEXT NOT NULL,\n        reservation_id TEXT NOT NULL,\n        ordinal INTEGER NOT NULL CHECK (typeof(ordinal)='integer' AND ordinal BETWEEN 1 AND 8),\n        request_bytes INTEGER NOT NULL CHECK (typeof(request_bytes)='integer' AND request_bytes BETWEEN 1 AND 16384),\n        response_bytes INTEGER NOT NULL CHECK (response_bytes=81920),\n        reserved_ms INTEGER NOT NULL CHECK (reserved_ms=5000),\n        authorized_at TEXT NOT NULL,\n        expires_at TEXT NOT NULL CHECK (expires_at>authorized_at),\n        state TEXT NOT NULL CHECK (state IN ('authorized','settled','cancelled','expired')),\n        terminal_at TEXT,\n        UNIQUE (reservation_id,call_id),\n        UNIQUE (reservation_id,ordinal),\n        FOREIGN KEY (ticket_id,reservation_id) REFERENCES ingest_context_tickets_next(id,reservation_id) ON DELETE CASCADE,\n        CHECK ((state='authorized' AND terminal_at IS NULL) OR (state<>'authorized' AND terminal_at IS NOT NULL))\n      )",
  },
] as const;
const INDEXES = [
  "CREATE INDEX ingest_requests_reservation ON ingest_reservation_requests(reservation_id)",
  "CREATE INDEX ingest_tickets_reservation ON ingest_tickets(reservation_id)",
  "CREATE INDEX ingest_admissions_reservation ON ingest_stage_admissions(reservation_id)",
  "CREATE UNIQUE INDEX context_request_reservation\n        ON ingest_reservation_requests(actor_id,operation_id,reservation_id)",
  "CREATE UNIQUE INDEX context_reservation_resource\n        ON ingest_reservations(id,resource_payload,worker_fence)",
  "CREATE INDEX context_tickets_reservation ON ingest_context_tickets(reservation_id)",
  "CREATE UNIQUE INDEX context_one_active_call\n        ON ingest_context_calls(reservation_id) WHERE state='authorized'",
] as const;
const REPLACEMENT_DDL = [
  "CREATE TABLE ingest_replacements (\n  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 256),\n  reservation_id TEXT NOT NULL REFERENCES ingest_reservations(id),\n  slot_id TEXT NOT NULL REFERENCES ingest_worker_slots(id),\n  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id),\n  old_resource_payload TEXT NOT NULL CHECK (length(old_resource_payload) BETWEEN 1 AND 4096),\n  old_worker_fence INTEGER CHECK (old_worker_fence IS NULL OR (typeof(old_worker_fence)='integer' AND old_worker_fence BETWEEN 1 AND 9007199254740991)),\n  old_resource_generation INTEGER NOT NULL CHECK (typeof(old_resource_generation)='integer' AND old_resource_generation BETWEEN 1 AND 9007199254740991),\n  old_credential_digest TEXT NOT NULL CHECK (length(old_credential_digest)=64 AND old_credential_digest NOT GLOB '*[^0-9a-f]*'),\n  owner_database_name TEXT NOT NULL CHECK (length(owner_database_name) BETWEEN 1 AND 64),\n  owner_registry_digest TEXT NOT NULL CHECK (length(owner_registry_digest)=64 AND owner_registry_digest NOT GLOB '*[^0-9a-f]*'),\n  lifecycle_authority_id TEXT NOT NULL CHECK (length(lifecycle_authority_id) BETWEEN 1 AND 256),\n  candidate_operation_id TEXT NOT NULL UNIQUE CHECK (length(candidate_operation_id) BETWEEN 1 AND 256),\n  reason TEXT NOT NULL CHECK (reason IN ('completed','fatal','expired','crashed','startup')),\n  phase TEXT NOT NULL CHECK (phase IN ('fencing','destroying','creating','verifying','complete')),\n  created_at TEXT NOT NULL,\n  updated_at TEXT NOT NULL,\n  fenced_at TEXT,\n  tenant_terminal_generation INTEGER CHECK (tenant_terminal_generation IS NULL OR (typeof(tenant_terminal_generation)='integer' AND tenant_terminal_generation BETWEEN 1 AND 9007199254740991)),\n  tenant_terminal_at TEXT,\n  tenant_terminal_digest TEXT CHECK (tenant_terminal_digest IS NULL OR (length(tenant_terminal_digest)=64 AND tenant_terminal_digest NOT GLOB '*[^0-9a-f]*')),\n  destroy_dispatched_at TEXT,\n  destroy_verified_at TEXT,\n  old_destruction_receipt_id TEXT CHECK (old_destruction_receipt_id IS NULL OR length(old_destruction_receipt_id) BETWEEN 1 AND 256),\n  old_destruction_verification_digest TEXT CHECK (old_destruction_verification_digest IS NULL OR (length(old_destruction_verification_digest)=64 AND old_destruction_verification_digest NOT GLOB '*[^0-9a-f]*')),\n  create_dispatched_at TEXT,\n  candidate_resource_payload TEXT CHECK (candidate_resource_payload IS NULL OR length(candidate_resource_payload) BETWEEN 1 AND 4096),\n  candidate_worker_origin TEXT CHECK (candidate_worker_origin IS NULL OR length(candidate_worker_origin) BETWEEN 1 AND 512),\n  candidate_wss_path TEXT CHECK (candidate_wss_path IS NULL OR length(candidate_wss_path) BETWEEN 1 AND 256),\n  candidate_credential_digest TEXT CHECK (candidate_credential_digest IS NULL OR (length(candidate_credential_digest)=64 AND candidate_credential_digest NOT GLOB '*[^0-9a-f]*')),\n  candidate_creation_receipt_id TEXT CHECK (candidate_creation_receipt_id IS NULL OR length(candidate_creation_receipt_id) BETWEEN 1 AND 256),\n  candidate_clean_receipt_id TEXT CHECK (candidate_clean_receipt_id IS NULL OR length(candidate_clean_receipt_id) BETWEEN 1 AND 256),\n  candidate_verification_digest TEXT CHECK (candidate_verification_digest IS NULL OR (length(candidate_verification_digest)=64 AND candidate_verification_digest NOT GLOB '*[^0-9a-f]*')),\n  candidate_verified_at TEXT,\n  completed_at TEXT,\n  claim_id TEXT CHECK (claim_id IS NULL OR length(claim_id) BETWEEN 1 AND 256),\n  claim_fence INTEGER NOT NULL DEFAULT 0 CHECK (typeof(claim_fence)='integer' AND claim_fence BETWEEN 0 AND 9007199254740991),\n  claim_expires_at TEXT,\n  failure_code TEXT CHECK (failure_code IS NULL OR failure_code IN ('owner_unavailable','identity_mismatch','destroy_unknown','create_unknown','candidate_invalid','deadline_exceeded','generation_exhausted')),\n  FOREIGN KEY (reservation_id,old_resource_payload,old_worker_fence) REFERENCES ingest_reservations(id,resource_payload,worker_fence),\n  CHECK ((claim_id IS NULL)=(claim_expires_at IS NULL)),\n  CHECK ((tenant_terminal_at IS NULL)=(tenant_terminal_digest IS NULL)),\n  CHECK (tenant_terminal_generation IS NULL OR tenant_terminal_at IS NOT NULL),\n  CHECK (phase='fencing' OR (fenced_at IS NOT NULL AND tenant_terminal_at IS NOT NULL)),\n  CHECK ((destroy_verified_at IS NULL)=(old_destruction_receipt_id IS NULL) AND (destroy_verified_at IS NULL)=(old_destruction_verification_digest IS NULL)),\n  CHECK (phase NOT IN ('creating','verifying','complete') OR (destroy_dispatched_at IS NOT NULL AND destroy_verified_at IS NOT NULL)),\n  CHECK ((candidate_resource_payload IS NULL)=(candidate_worker_origin IS NULL) AND (candidate_resource_payload IS NULL)=(candidate_wss_path IS NULL) AND (candidate_resource_payload IS NULL)=(candidate_credential_digest IS NULL) AND (candidate_resource_payload IS NULL)=(candidate_creation_receipt_id IS NULL)),\n  CHECK (phase NOT IN ('verifying','complete') OR (create_dispatched_at IS NOT NULL AND candidate_resource_payload IS NOT NULL)),\n  CHECK ((candidate_verified_at IS NULL)=(candidate_clean_receipt_id IS NULL) AND (candidate_verified_at IS NULL)=(candidate_verification_digest IS NULL)),\n  CHECK ((phase='complete')=(completed_at IS NOT NULL)),\n  CHECK (phase<>'complete' OR candidate_verified_at IS NOT NULL)\n)",
  "CREATE UNIQUE INDEX ingest_replacements_unfinished_reservation ON ingest_replacements(reservation_id) WHERE phase<>'complete'",
  "CREATE UNIQUE INDEX ingest_replacements_unfinished_slot ON ingest_replacements(slot_id) WHERE phase<>'complete'",
  "CREATE TRIGGER ingest_replacements_identity BEFORE UPDATE ON ingest_replacements WHEN OLD.phase='complete' OR OLD.id IS NOT NEW.id OR OLD.reservation_id IS NOT NEW.reservation_id OR OLD.slot_id IS NOT NEW.slot_id OR OLD.tenant_id IS NOT NEW.tenant_id OR OLD.old_resource_payload IS NOT NEW.old_resource_payload OR OLD.old_worker_fence IS NOT NEW.old_worker_fence OR OLD.old_resource_generation IS NOT NEW.old_resource_generation OR OLD.old_credential_digest IS NOT NEW.old_credential_digest OR OLD.owner_database_name IS NOT NEW.owner_database_name OR OLD.owner_registry_digest IS NOT NEW.owner_registry_digest OR OLD.lifecycle_authority_id IS NOT NEW.lifecycle_authority_id OR OLD.candidate_operation_id IS NOT NEW.candidate_operation_id OR OLD.reason IS NOT NEW.reason OR OLD.created_at IS NOT NEW.created_at BEGIN SELECT RAISE(ABORT,'Replacement identity is immutable'); END",
] as const;

async function schemaFingerprint(
  db: wr<Kysely<Record<string, unknown>>>,
): Promise<string> {
  const rows = await sql<{
    type: string;
    name: string;
    tbl_name: string;
    sql: string | null;
  }>`SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name`.execute(
    db,
  );
  return createHash("sha256").update(JSON.stringify(rows.rows)).digest("hex");
}

async function requireForeignKeys(
  db: wr<Kysely<Record<string, unknown>>>,
): Promise<void> {
  const enabled = await sql<{
    foreign_keys: number;
  }>`PRAGMA foreign_keys`.execute(db);
  const errors = await sql`PRAGMA foreign_key_check`.execute(db);
  if (enabled.rows[0]?.foreign_keys !== 1 || errors.rows.length !== 0)
    throw new Error("Ingest history requires valid enforced foreign keys");
}

export const controlIngestReservationHistoryMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        await requireForeignKeys(trx);
        const fingerprint = await schemaFingerprint(trx);
        if (fingerprint === POST_SCHEMA) {
          const captured = await sql<{
            count: number;
          }>`SELECT count(*) AS count FROM ingest_replacements`.execute(trx);
          if (captured.rows[0]?.count !== 0)
            throw new Error("Unrecorded replacement history");
          return;
        }
        if (fingerprint !== PRE_SCHEMA)
          throw new Error("Unrecognized ingest history pre-schema");
        for (const table of TABLES) {
          await sql.raw(table.replacement).execute(trx);
          if (table.name === "ingest_reservations")
            await sql`CREATE UNIQUE INDEX context_reservation_resource_next ON ingest_reservations_next(id,resource_payload,worker_fence)`.execute(
              trx,
            );
          if (table.name === "ingest_reservation_requests")
            await sql`CREATE UNIQUE INDEX context_request_reservation_next ON ingest_reservation_requests_next(actor_id,operation_id,reservation_id)`.execute(
              trx,
            );
          await sql`INSERT INTO ${sql.table(`${table.name}_next`)} SELECT * FROM ${sql.table(table.name)}`.execute(
            trx,
          );
          const difference =
            await sql`SELECT 1 FROM (SELECT * FROM ${sql.table(table.name)} EXCEPT SELECT * FROM ${sql.table(`${table.name}_next`)}) UNION ALL SELECT 1 FROM (SELECT * FROM ${sql.table(`${table.name}_next`)} EXCEPT SELECT * FROM ${sql.table(table.name)}) LIMIT 1`.execute(
              trx,
            );
          if (difference.rows.length !== 0)
            throw new Error("Ingest history copy differs");
        }
        for (let index = TABLES.length - 1; index >= 0; index--) {
          const table = TABLES[index];
          if (table === undefined)
            throw new Error("Missing ingest history table");
          await sql`DROP TABLE ${sql.table(table.name)}`.execute(trx);
        }
        for (const table of TABLES)
          await sql`ALTER TABLE ${sql.table(`${table.name}_next`)} RENAME TO ${sql.id(table.name)}`.execute(
            trx,
          );
        await sql`DROP INDEX context_reservation_resource_next`.execute(trx);
        await sql`DROP INDEX context_request_reservation_next`.execute(trx);
        for (const index of INDEXES) await sql.raw(index).execute(trx);
        await sql`CREATE UNIQUE INDEX ingest_reservations_live_tenant ON ingest_reservations(tenant_id) WHERE state IN ('reserving','active','quarantined')`.execute(
          trx,
        );
        await sql`CREATE UNIQUE INDEX ingest_reservations_live_slot ON ingest_reservations(slot_id) WHERE state IN ('reserving','active','quarantined')`.execute(
          trx,
        );
        for (const ddl of REPLACEMENT_DDL) await sql.raw(ddl).execute(trx);
        await requireForeignKeys(trx);
        if ((await schemaFingerprint(trx)) !== POST_SCHEMA)
          throw new Error("Unexpected ingest history post-schema");
      });
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        await requireForeignKeys(trx);
        const fingerprint = await schemaFingerprint(trx);
        if (fingerprint === PRE_SCHEMA) return;
        if (fingerprint !== POST_SCHEMA)
          throw new Error("Unrecognized ingest history post-schema");
        const names = [
          ...TABLES.map((table: r<(typeof TABLES)[number]>) => table.name),
          "ingest_worker_slots",
          "ingest_replacements",
          "first_funding_claims",
          "group_work_attempts",
          "group_suggestion_receipts",
          "batch_terminal_acceptances",
        ];
        for (const name of names) {
          const captured =
            await sql`SELECT 1 FROM ${sql.table(name)} LIMIT 1`.execute(trx);
          if (captured.rows.length !== 0)
            throw new Error("Cannot remove captured ingest history");
        }
        await sql`DROP TABLE ingest_replacements`.execute(trx);
        for (let index = TABLES.length - 1; index >= 0; index--) {
          const table = TABLES[index];
          if (table === undefined)
            throw new Error("Missing ingest history table");
          await sql`DROP TABLE ${sql.table(table.name)}`.execute(trx);
        }
        for (const table of TABLES) await sql.raw(table.original).execute(trx);
        for (const index of INDEXES) await sql.raw(index).execute(trx);
        await requireForeignKeys(trx);
        if ((await schemaFingerprint(trx)) !== PRE_SCHEMA)
          throw new Error("Unexpected restored ingest schema");
      });
  },
};
