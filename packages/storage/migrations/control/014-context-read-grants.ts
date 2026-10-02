import { sql, type Kysely, type Migration, type Transaction } from "kysely";

export const controlContextReadGrantsMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        await sql`CREATE UNIQUE INDEX context_request_reservation
        ON ingest_reservation_requests(actor_id,operation_id,reservation_id)`.execute(
          trx,
        );
        await sql`CREATE UNIQUE INDEX context_reservation_resource
        ON ingest_reservations(id,resource_payload,worker_fence)`.execute(trx);
        await sql`CREATE TABLE ingest_context_usage (
        reservation_id TEXT NOT NULL PRIMARY KEY REFERENCES ingest_reservations(id),
        call_count INTEGER NOT NULL DEFAULT 0 CHECK (typeof(call_count)='integer' AND call_count BETWEEN 0 AND 8),
        reserved_bytes INTEGER NOT NULL DEFAULT 0 CHECK (typeof(reserved_bytes)='integer' AND reserved_bytes=call_count*98304),
        reserved_ms INTEGER NOT NULL DEFAULT 0 CHECK (typeof(reserved_ms)='integer' AND reserved_ms=call_count*5000)
      )`.execute(trx);
        await sql`CREATE TABLE ingest_context_tickets (
        id TEXT NOT NULL PRIMARY KEY CHECK (length(CAST(id AS BLOB)) BETWEEN 1 AND 256),
        reservation_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        scope_payload TEXT NOT NULL CHECK (length(CAST(scope_payload AS BLOB)) BETWEEN 1 AND 8192),
        resource_payload TEXT NOT NULL CHECK (length(CAST(resource_payload AS BLOB)) BETWEEN 1 AND 4096),
        worker_fence INTEGER NOT NULL CHECK (typeof(worker_fence)='integer' AND worker_fence BETWEEN 1 AND 9007199254740991),
        ticket_digest TEXT NOT NULL UNIQUE CHECK (length(ticket_digest)=64 AND ticket_digest NOT GLOB '*[^0-9a-f]*'),
        issued_at TEXT NOT NULL,
        expires_at TEXT NOT NULL CHECK (expires_at>issued_at),
        socket_id TEXT UNIQUE,
        socket_expires_at TEXT,
        consumed_at TEXT,
        closed_at TEXT,
        UNIQUE (id,reservation_id),
        FOREIGN KEY (actor_id,operation_id,reservation_id)
          REFERENCES ingest_reservation_requests(actor_id,operation_id,reservation_id) ON DELETE CASCADE,
        FOREIGN KEY (reservation_id,resource_payload,worker_fence)
          REFERENCES ingest_reservations(id,resource_payload,worker_fence),
        CHECK ((socket_id IS NULL AND socket_expires_at IS NULL AND consumed_at IS NULL AND closed_at IS NULL)
          OR (socket_id IS NOT NULL AND socket_expires_at IS NOT NULL AND consumed_at IS NOT NULL))
      )`.execute(trx);
        await sql`CREATE INDEX context_tickets_reservation ON ingest_context_tickets(reservation_id)`.execute(
          trx,
        );
        await sql`CREATE TABLE ingest_context_calls (
        call_id TEXT NOT NULL PRIMARY KEY CHECK (length(CAST(call_id AS BLOB)) BETWEEN 1 AND 256),
        ticket_id TEXT NOT NULL,
        reservation_id TEXT NOT NULL,
        ordinal INTEGER NOT NULL CHECK (typeof(ordinal)='integer' AND ordinal BETWEEN 1 AND 8),
        request_bytes INTEGER NOT NULL CHECK (typeof(request_bytes)='integer' AND request_bytes BETWEEN 1 AND 16384),
        response_bytes INTEGER NOT NULL CHECK (response_bytes=81920),
        reserved_ms INTEGER NOT NULL CHECK (reserved_ms=5000),
        authorized_at TEXT NOT NULL,
        expires_at TEXT NOT NULL CHECK (expires_at>authorized_at),
        state TEXT NOT NULL CHECK (state IN ('authorized','settled','cancelled','expired')),
        terminal_at TEXT,
        UNIQUE (reservation_id,call_id),
        UNIQUE (reservation_id,ordinal),
        FOREIGN KEY (ticket_id,reservation_id) REFERENCES ingest_context_tickets(id,reservation_id) ON DELETE CASCADE,
        CHECK ((state='authorized' AND terminal_at IS NULL) OR (state<>'authorized' AND terminal_at IS NOT NULL))
      )`.execute(trx);
        await sql`CREATE UNIQUE INDEX context_one_active_call
        ON ingest_context_calls(reservation_id) WHERE state='authorized'`.execute(
          trx,
        );
      });
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const captured = await sql<{ captured: number }>`SELECT (
        EXISTS(SELECT 1 FROM ingest_context_tickets) OR
        EXISTS(SELECT 1 FROM ingest_context_calls) OR
        EXISTS(SELECT 1 FROM ingest_context_usage)
      ) AS captured`.execute(trx);
        if (captured.rows[0]?.captured !== 0)
          throw new Error("Cannot remove captured context authority");
        await trx.schema.dropTable("ingest_context_calls").execute();
        await trx.schema.dropTable("ingest_context_tickets").execute();
        await trx.schema.dropTable("ingest_context_usage").execute();
        await sql`DROP INDEX context_reservation_resource`.execute(trx);
        await sql`DROP INDEX context_request_reservation`.execute(trx);
      });
  },
};
