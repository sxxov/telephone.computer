import { sql, type Kysely, type Migration } from "kysely";

export const controlIngestDevicesMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`CREATE TABLE ingest_devices (
      id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 1 AND 256),
      user_id TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
      installation_id TEXT NOT NULL CHECK (length(installation_id) BETWEEN 1 AND 256),
      created_at TEXT NOT NULL,
      revoked_at TEXT,
      UNIQUE (user_id, installation_id)
    )`.execute(db);
  },

  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db.schema.dropTable("ingest_devices").ifExists().execute();
  },
};
