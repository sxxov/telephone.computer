import { sql, type Kysely, type Migration } from "kysely";

export const tenantIdentityMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`CREATE TABLE tenant_identity (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      tenant_id TEXT NOT NULL,
      database_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`.execute(db);
  },
};
