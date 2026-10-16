import { AppError } from "@server/common/platform/errors";
import { LibsqlError, type Client } from "@libsql/client";
import { baselineStatements } from "./migrations/0001-baseline";
import { sourceChangeStatements } from "./migrations/0002-source-changes";
import { revisionOrderStatements } from "./migrations/0003-revision-order";
import { memoryTextSearchStatements } from "./migrations/0004-memory-text-search";
import { userDeletedMemoriesStatements } from "./migrations/0005-user-deleted-memories";

export interface TenantMigration {
  version: number;
  minSupported: number;
  statements: readonly string[];
}

/**
 * The one tenant migration list. The app passes the embedding width
 * (`EMBEDDING_DIMS` from the llm task registry); tests pass a small one.
 */
export function tenantMigrations(
  embeddingDims: number,
): readonly TenantMigration[] {
  return [
    {
      version: 1,
      minSupported: 1,
      statements: baselineStatements(embeddingDims),
    },
    // Expand-only: version 1 readers ignore the trigger, so they still open it.
    { version: 2, minSupported: 1, statements: sourceChangeStatements },
    // Expand-only: a new nullable column and a stricter trigger; version 1 and 2 readers still open it.
    { version: 3, minSupported: 1, statements: revisionOrderStatements },
    // Expand-only: replaces a full-text table no reader version ever used, and adds its content rows.
    { version: 4, minSupported: 1, statements: memoryTextSearchStatements },
    // Expand-only: widens the invalidation reasons by rebuilding the table; version 1 to 4 code still reads and writes it.
    { version: 5, minSupported: 1, statements: userDeletedMemoriesStatements },
  ];
}

const schemaMigrationTable = `CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY CHECK (version >= 1),
  min_supported INTEGER NOT NULL CHECK (min_supported >= 1 AND min_supported <= version),
  applied_at INTEGER NOT NULL
)`;

async function schemaVersion(client: Client): Promise<number> {
  const table = await client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
  );
  if (table.rows.length === 0) return 0;
  const latest = await client.execute(
    "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1",
  );
  if (latest.rows.length === 0) return 0;
  const version = latest.rows[0]?.version;
  if (
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    version < 1
  )
    throw new AppError("tenant_db_schema_version_invalid", {});
  return version;
}

export async function migrateTenantDb(
  client: Client,
  list: r<readonly TenantMigration[]>,
  targetVersion: number,
  now: number,
): Promise<{ kind: "migrated" | "already_migrated"; schemaVersion: number }> {
  if (!list.some((migration) => migration.version === targetVersion))
    throw new AppError("tenant_db_migration_target_unknown", {});
  let current = await schemaVersion(client);
  let migrated = false;
  for (const migration of list) {
    if (migration.version <= current || migration.version > targetVersion)
      continue;
    if (migration.version !== current + 1)
      throw new AppError("tenant_db_migration_version_gap", {});
    try {
      await client.batch(
        [
          schemaMigrationTable,
          {
            sql: "INSERT INTO schema_migrations(version, min_supported, applied_at) VALUES (?, ?, ?)",
            args: [migration.version, migration.minSupported, now],
          },
          ...migration.statements,
        ],
        "write",
      );
      current = migration.version;
      migrated = true;
    } catch (error) {
      if (
        !(error instanceof LibsqlError) ||
        !(
          error.code === "SQLITE_CONSTRAINT_PRIMARYKEY" ||
          error.rawCode === 1555
        ) ||
        !error.message.endsWith(
          "UNIQUE constraint failed: schema_migrations.version",
        )
      )
        throw error;
      const committed = await schemaVersion(client);
      if (committed < migration.version) throw error;
      current = committed;
    }
  }
  return {
    kind: migrated ? "migrated" : "already_migrated",
    schemaVersion: current,
  };
}
