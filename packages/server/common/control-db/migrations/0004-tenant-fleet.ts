import { sql, type Kysely, type Migration } from "kysely";

export const tenantFleetMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    await sql`CREATE TABLE tenant_fleet_rollouts (
      target_version INTEGER NOT NULL PRIMARY KEY CHECK (target_version > 0),
      phase TEXT NOT NULL CHECK (phase IN ('canary', 'remainder', 'complete')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`.execute(db);
    await sql`CREATE TABLE tenant_fleet_canaries (
      target_version INTEGER NOT NULL REFERENCES tenant_fleet_rollouts (target_version),
      tenant_id TEXT NOT NULL REFERENCES tenants (user_id),
      PRIMARY KEY (target_version, tenant_id)
    )`.execute(db);
    await sql`CREATE TABLE tenant_migration_claim_guard (
      id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
      generation INTEGER NOT NULL
    )`.execute(db);
    await sql`INSERT INTO tenant_migration_claim_guard (id, generation)
      VALUES (1, 0)`.execute(db);
    await sql`CREATE UNIQUE INDEX jobs_tenant_migration_lease
      ON jobs (tenant_id) WHERE kind = 'migrate_tenant' AND state = 'leased'`.execute(
      db,
    );
  },
};
