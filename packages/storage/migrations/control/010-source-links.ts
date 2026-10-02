import { sql, type Kysely, type Migration } from "kysely";

export const controlSourceLinksMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`CREATE UNIQUE INDEX ingest_devices_actor_id
      ON ingest_devices (user_id, id)`.execute(db);
    await sql`CREATE TABLE owner_source_connections (
      id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 1 AND 256),
      user_id TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
      network TEXT NOT NULL CHECK (network = 'whatsapp'),
      account_id TEXT NOT NULL CHECK (length(account_id) BETWEEN 1 AND 256),
      UNIQUE (user_id, network, account_id),
      UNIQUE (user_id, id),
      UNIQUE (user_id, id, network, account_id)
    )`.execute(db);
    await sql`CREATE TABLE device_source_links (
      id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 1 AND 256),
      user_id TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
      registration_id TEXT NOT NULL,
      owner_connection_id TEXT NOT NULL,
      network TEXT NOT NULL CHECK (network = 'whatsapp'),
      account_id TEXT NOT NULL CHECK (length(account_id) BETWEEN 1 AND 256),
      local_connection_id TEXT NOT NULL CHECK (
        length(local_connection_id) = 48 AND local_connection_id NOT GLOB '*[^0-9a-f]*'
      ),
      link_epoch TEXT NOT NULL CHECK (
        length(link_epoch) = 48 AND link_epoch NOT GLOB '*[^0-9a-f]*'
      ),
      UNIQUE (user_id, registration_id, network, account_id),
      FOREIGN KEY (user_id, registration_id)
        REFERENCES ingest_devices (user_id, id) ON DELETE CASCADE,
      FOREIGN KEY (user_id, owner_connection_id, network, account_id)
        REFERENCES owner_source_connections (user_id, id, network, account_id) ON DELETE CASCADE
    )`.execute(db);
  },

  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    const state = await sql<{ captured: number }>`SELECT (
      EXISTS (SELECT 1 FROM device_source_links)
      OR EXISTS (SELECT 1 FROM owner_source_connections)
    ) AS captured`.execute(db);
    if (state.rows[0]?.captured !== 0) {
      throw new Error("Cannot remove captured source links");
    }
    await db.schema.dropTable("device_source_links").execute();
    await db.schema.dropTable("owner_source_connections").execute();
    await db.schema.dropIndex("ingest_devices_actor_id").execute();
  },
};
