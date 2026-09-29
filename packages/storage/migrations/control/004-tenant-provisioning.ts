import { sql, type Kysely, type Migration } from "kysely";

export const controlTenantProvisioningMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`CREATE TABLE tenants (
      tenant_id TEXT PRIMARY KEY,
      database_name TEXT NOT NULL UNIQUE,
      schema_version INTEGER,
      ready INTEGER NOT NULL CHECK (ready IN (0, 1)),
      updated_at TEXT NOT NULL
    )`.execute(db);
    await sql`CREATE TABLE tenant_operations (
      tenant_id TEXT PRIMARY KEY REFERENCES tenants (tenant_id) ON DELETE CASCADE,
      operation_id TEXT NOT NULL UNIQUE,
      generation INTEGER NOT NULL CHECK (generation >= 1),
      state TEXT NOT NULL CHECK (state IN ('pending', 'failed', 'ready')),
      error_code TEXT,
      updated_at TEXT NOT NULL
    )`.execute(db);
  },
};
