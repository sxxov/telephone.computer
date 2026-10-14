import { sql, type Kysely, type Migration } from "kysely";

export const revokedDevicesMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // Devices the API revoked (M4b): their registrations are revoked, and a push capability minted before the
    // revocation can no longer create one. A row is kept far longer than any capability lives.
    await sql`CREATE TABLE revoked_devices (
      user_id TEXT NOT NULL CHECK (length(user_id) BETWEEN 1 AND 256),
      device_id TEXT NOT NULL CHECK (length(device_id) BETWEEN 1 AND 256),
      revoked_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, device_id)
    )`.execute(db);
    // Each revocation purges a bounded page of the oldest rows past their retention.
    await sql`CREATE INDEX revoked_devices_age ON revoked_devices (revoked_at)`.execute(
      db,
    );
  },
};
