import { sql, type Kysely, type Migration } from "kysely";

export const controlGroupDomainMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    const existing = await sql<{
      count: number;
    }>`SELECT COUNT(*) AS count FROM paid_groups`.execute(db);
    if ((existing.rows[0]?.count ?? 0) !== 0) {
      throw new Error(
        "Group-domain migration requires explicit mapping for existing paid groups",
      );
    }
    await sql`ALTER TABLE paid_groups ADD COLUMN name TEXT
      CHECK (name IS NOT NULL AND length(name) > 0)`.execute(db);
    await sql`ALTER TABLE paid_groups ADD COLUMN owner_tenant_id TEXT
      CHECK (owner_tenant_id IS NOT NULL AND length(owner_tenant_id) > 0)`.execute(
      db,
    );
    await sql`ALTER TABLE paid_groups ADD COLUMN access_revision INTEGER NOT NULL DEFAULT 0`.execute(
      db,
    );
    await sql`ALTER TABLE paid_groups ADD COLUMN created_at TEXT
      CHECK (created_at IS NOT NULL AND length(created_at) > 0)`.execute(db);
    await sql`ALTER TABLE memberships ADD COLUMN role TEXT NOT NULL DEFAULT 'member'
      CHECK (role IN ('owner', 'admin', 'member'))`.execute(db);
    await sql`ALTER TABLE group_suggestions ADD COLUMN group_access_revision
      INTEGER NOT NULL DEFAULT 0`.execute(db);

    await sql`CREATE TABLE pilot_creation_grants (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      issued_at TEXT NOT NULL,
      consumed_group_id TEXT UNIQUE REFERENCES paid_groups (id)
    )`.execute(db);
    await sql`CREATE INDEX pilot_creation_grants_available
      ON pilot_creation_grants (tenant_id, issued_at, id)
      WHERE consumed_group_id IS NULL`.execute(db);

    await sql`CREATE TABLE group_entitlements (
      group_id TEXT PRIMARY KEY REFERENCES paid_groups (id) ON DELETE CASCADE,
      grant_id TEXT NOT NULL UNIQUE REFERENCES pilot_creation_grants (id),
      active INTEGER NOT NULL CHECK (active IN (0, 1)),
      activated_at TEXT NOT NULL
    )`.execute(db);

    await sql`CREATE TABLE group_creation_operations (
      tenant_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      name TEXT NOT NULL,
      group_id TEXT NOT NULL UNIQUE REFERENCES paid_groups (id),
      PRIMARY KEY (tenant_id, operation_id)
    )`.execute(db);

    await sql`CREATE TABLE chat_selection_rules (
      group_id TEXT NOT NULL REFERENCES paid_groups (id) ON DELETE CASCADE,
      owner_tenant_id TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('all', 'explicit')),
      revision INTEGER NOT NULL CHECK (revision >= 0),
      PRIMARY KEY (group_id, owner_tenant_id),
      FOREIGN KEY (group_id, owner_tenant_id)
        REFERENCES memberships (group_id, tenant_id)
    )`.execute(db);

    await sql`CREATE TABLE selection_operations (
      group_id TEXT NOT NULL,
      owner_tenant_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      resulting_revision INTEGER NOT NULL,
      PRIMARY KEY (group_id, owner_tenant_id, operation_id),
      FOREIGN KEY (group_id, owner_tenant_id)
        REFERENCES chat_selection_rules (group_id, owner_tenant_id)
        ON DELETE CASCADE
    )`.execute(db);

    await sql`CREATE TABLE owner_chat_bindings (
      owner_tenant_id TEXT NOT NULL,
      chat_key TEXT NOT NULL,
      network TEXT NOT NULL CHECK (network IN ('whatsapp', 'instagram', 'facebook_messenger')),
      account_id TEXT NOT NULL,
      realm_id TEXT,
      conversation_id TEXT NOT NULL,
      PRIMARY KEY (owner_tenant_id, chat_key)
    )`.execute(db);
  },
};
