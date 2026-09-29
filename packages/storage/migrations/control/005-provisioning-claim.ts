import { sql, type Kysely, type Migration } from "kysely";

export const controlProvisioningClaimMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`ALTER TABLE tenant_operations ADD COLUMN provision_claim_id TEXT`.execute(
      db,
    );
    await sql`ALTER TABLE tenant_operations ADD COLUMN provision_claim_expires_at TEXT`.execute(
      db,
    );
    await sql`ALTER TABLE tenant_operations ADD COLUMN provision_claim_fence INTEGER NOT NULL DEFAULT 0 CHECK (provision_claim_fence >= 0)`.execute(
      db,
    );
    await sql`ALTER TABLE tenant_operations ADD COLUMN provision_expected_organization_id TEXT`.execute(
      db,
    );
    await sql`ALTER TABLE tenant_operations ADD COLUMN provision_expected_group_name TEXT`.execute(
      db,
    );
    await sql`ALTER TABLE tenant_operations ADD COLUMN provision_funding_paid_group_id TEXT REFERENCES paid_groups (id) ON DELETE SET NULL`.execute(
      db,
    );
    await sql`ALTER TABLE tenant_operations ADD COLUMN provision_create_dispatched_at TEXT`.execute(
      db,
    );
    await sql`ALTER TABLE tenant_operations ADD COLUMN provision_provider_database_id TEXT`.execute(
      db,
    );
    await sql`ALTER TABLE tenant_operations ADD COLUMN provision_provider_database_name TEXT`.execute(
      db,
    );
    await sql`ALTER TABLE tenant_operations ADD COLUMN provision_provider_hostname TEXT`.execute(
      db,
    );
    await sql`ALTER TABLE tenant_operations ADD COLUMN provision_provider_organization_id TEXT`.execute(
      db,
    );
    await sql`ALTER TABLE tenant_operations ADD COLUMN provision_provider_group_name TEXT`.execute(
      db,
    );
    await sql`CREATE UNIQUE INDEX tenant_operations_provision_claim_id_unique
      ON tenant_operations (provision_claim_id) WHERE provision_claim_id IS NOT NULL`.execute(
      db,
    );
  },
};
