import { sql, type Kysely, type Migration } from "kysely";

export const streamTicketsMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // A single-use ticket that lets one device open its job's stream on one machine.
    // Only the ticket's digest is stored; the ticket itself goes to the device once.
    await sql`CREATE TABLE stream_tickets (
      ticket_digest TEXT PRIMARY KEY NOT NULL
        CHECK (length(ticket_digest) = 64 AND ticket_digest NOT GLOB '*[^0-9a-f]*'),
      job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
      device_id TEXT NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
      machine_id TEXT NOT NULL CHECK (length(machine_id) BETWEEN 1 AND 128),
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      created_at INTEGER NOT NULL,
      CHECK (expires_at > created_at),
      CHECK (used_at IS NULL OR used_at >= created_at)
    )`.execute(db);
    // Issuing a ticket purges a bounded page of expired ones, oldest first.
    await sql`CREATE INDEX stream_tickets_expiry ON stream_tickets (expires_at)`.execute(
      db,
    );
  },
};
