import { sql, type Kysely, type Migration } from "kysely";

export const baselineMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // One device's web push subscription for one source account. The endpoint and manage tokens went to the
    // device once; only their digests are stored. `destination` is the device's APNs or FCM token.
    await sql`CREATE TABLE push_registrations (
      id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 1 AND 128),
      endpoint_digest TEXT NOT NULL UNIQUE
        CHECK (length(endpoint_digest) = 64 AND endpoint_digest NOT GLOB '*[^0-9a-f]*'),
      manage_digest TEXT NOT NULL
        CHECK (length(manage_digest) = 64 AND manage_digest NOT GLOB '*[^0-9a-f]*'),
      user_id TEXT NOT NULL CHECK (length(user_id) BETWEEN 1 AND 256),
      device_id TEXT NOT NULL CHECK (length(device_id) BETWEEN 1 AND 256),
      network TEXT NOT NULL CHECK (network IN ('whatsapp', 'instagram', 'facebook_messenger')),
      platform TEXT NOT NULL CHECK (platform IN ('apns', 'fcm')),
      environment TEXT,
      destination TEXT NOT NULL CHECK (length(destination) BETWEEN 1 AND 1024),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      revoked_at INTEGER,
      revoke_reason TEXT CHECK (revoke_reason IN ('device', 'destination_invalid')),
      CHECK (
        (platform = 'apns' AND environment IN ('production', 'sandbox'))
        OR (platform = 'fcm' AND environment IS NULL)
      ),
      CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
      CHECK (updated_at >= created_at)
    )`.execute(db);
    // A later revocation of a device's registrations reads them by device.
    await sql`CREATE INDEX push_registrations_device ON push_registrations (user_id, device_id)`.execute(
      db,
    );
    // Content-free delivery records: which ciphertext digests one destination has been sent, kept for the
    // de-duplication window. A claim without `sent_at` is a forward in flight.
    await sql`CREATE TABLE push_deliveries (
      registration_id TEXT NOT NULL REFERENCES push_registrations (id) ON DELETE CASCADE,
      message_digest TEXT NOT NULL
        CHECK (length(message_digest) = 64 AND message_digest NOT GLOB '*[^0-9a-f]*'),
      claimed_at INTEGER NOT NULL,
      sent_at INTEGER CHECK (sent_at IS NULL OR sent_at >= claimed_at),
      PRIMARY KEY (registration_id, message_digest)
    )`.execute(db);
    // Each claim purges a bounded page of expired records, oldest first.
    await sql`CREATE INDEX push_deliveries_claimed ON push_deliveries (claimed_at)`.execute(
      db,
    );
  },
};
