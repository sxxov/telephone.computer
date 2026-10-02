import { sql, type Kysely, type Migration, type Transaction } from "kysely";

export const controlIngestReservationsMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        await sql`CREATE TABLE ingest_worker_slots (
        id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 256),
        worker_id TEXT NOT NULL UNIQUE CHECK (length(worker_id) BETWEEN 1 AND 256),
        machine_id TEXT NOT NULL UNIQUE CHECK (length(machine_id) BETWEEN 1 AND 256),
        volume_id TEXT NOT NULL UNIQUE CHECK (length(volume_id) BETWEEN 1 AND 256),
        resource_generation INTEGER NOT NULL CHECK (resource_generation BETWEEN 1 AND 9007199254740991),
        worker_origin TEXT NOT NULL CHECK (length(worker_origin) BETWEEN 1 AND 512),
        wss_path TEXT NOT NULL CHECK (length(wss_path) BETWEEN 1 AND 256),
        lifecycle_authority_id TEXT NOT NULL CHECK (length(lifecycle_authority_id) BETWEEN 1 AND 256),
        clean_receipt_id TEXT NOT NULL CHECK (length(clean_receipt_id) BETWEEN 1 AND 256),
        verified_at TEXT NOT NULL,
        credential_digest TEXT NOT NULL UNIQUE CHECK (length(credential_digest)=64 AND credential_digest NOT GLOB '*[^0-9a-f]*'),
        state TEXT NOT NULL CHECK (state IN ('available','reserving','active','quarantined','replacing'))
      )`.execute(trx);
        await sql`CREATE TABLE ingest_reservations (
        id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 256),
        tenant_id TEXT NOT NULL UNIQUE REFERENCES tenants(tenant_id),
        slot_id TEXT NOT NULL UNIQUE REFERENCES ingest_worker_slots(id),
        resource_payload TEXT NOT NULL CHECK (length(resource_payload) BETWEEN 1 AND 4096),
        state TEXT NOT NULL CHECK (state IN ('reserving','active','quarantined')),
        worker_fence INTEGER CHECK (worker_fence BETWEEN 1 AND 9007199254740991),
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        activation_receipt TEXT,
        metadata_count INTEGER NOT NULL DEFAULT 0 CHECK (metadata_count BETWEEN 0 AND 128),
        CHECK (state<>'active' OR (worker_fence IS NOT NULL AND activation_receipt IS NOT NULL))
      )`.execute(trx);
        await sql`CREATE TABLE ingest_reservation_requests (
        actor_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
        operation_id TEXT NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 256),
        reservation_id TEXT NOT NULL REFERENCES ingest_reservations(id),
        request_payload TEXT NOT NULL CHECK (length(request_payload) BETWEEN 1 AND 8192),
        scope_payload TEXT NOT NULL CHECK (length(scope_payload) BETWEEN 1 AND 8192),
        created_at TEXT NOT NULL,
        PRIMARY KEY (actor_id,operation_id)
      )`.execute(trx);
        await sql`CREATE INDEX ingest_requests_reservation ON ingest_reservation_requests(reservation_id)`.execute(
          trx,
        );
        await sql`CREATE TABLE ingest_tickets (
        id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 256),
        reservation_id TEXT NOT NULL REFERENCES ingest_reservations(id),
        actor_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        scope_payload TEXT NOT NULL CHECK (length(scope_payload) BETWEEN 1 AND 8192),
        ticket_digest TEXT NOT NULL UNIQUE CHECK (length(ticket_digest)=64 AND ticket_digest NOT GLOB '*[^0-9a-f]*'),
        issued_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        socket_id TEXT UNIQUE,
        socket_expires_at TEXT,
        consumed_at TEXT,
        UNIQUE (id,reservation_id),
        FOREIGN KEY (actor_id,operation_id) REFERENCES ingest_reservation_requests(actor_id,operation_id) ON DELETE CASCADE,
        CHECK ((socket_id IS NULL AND socket_expires_at IS NULL AND consumed_at IS NULL)
          OR (socket_id IS NOT NULL AND socket_expires_at IS NOT NULL AND consumed_at IS NOT NULL))
      )`.execute(trx);
        await sql`CREATE INDEX ingest_tickets_reservation ON ingest_tickets(reservation_id)`.execute(
          trx,
        );
        await sql`CREATE TABLE ingest_stage_admissions (
        id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 256),
        reservation_id TEXT NOT NULL REFERENCES ingest_reservations(id),
        ticket_id TEXT NOT NULL,
        operation_id TEXT NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 256),
        declaration_payload TEXT NOT NULL CHECK (length(declaration_payload) BETWEEN 1 AND 16384),
        grant_payload TEXT NOT NULL CHECK (length(grant_payload) BETWEEN 1 AND 16384),
        issued_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        FOREIGN KEY (ticket_id,reservation_id) REFERENCES ingest_tickets(id,reservation_id),
        UNIQUE (ticket_id,operation_id)
      )`.execute(trx);
        await sql`CREATE INDEX ingest_admissions_reservation ON ingest_stage_admissions(reservation_id)`.execute(
          trx,
        );
      });
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const captured = await sql<{ captured: number }>`SELECT (
        EXISTS(SELECT 1 FROM ingest_reservations) OR EXISTS(SELECT 1 FROM ingest_worker_slots)
      ) AS captured`.execute(trx);
        if (captured.rows[0]?.captured !== 0)
          throw new Error("Cannot remove captured ingest authority");
        await trx.schema.dropTable("ingest_stage_admissions").execute();
        await trx.schema.dropTable("ingest_tickets").execute();
        await trx.schema.dropTable("ingest_reservation_requests").execute();
        await trx.schema.dropTable("ingest_reservations").execute();
        await trx.schema.dropTable("ingest_worker_slots").execute();
      });
  },
};
