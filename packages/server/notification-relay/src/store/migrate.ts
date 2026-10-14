import { AppError } from "@server/common/platform/errors";
import { Migrator, type Kysely } from "kysely";
import { baselineMigration } from "./migrations/0001-baseline";
import { revokedDevicesMigration } from "./migrations/0002-revoked-devices";
import type { RelaySchema } from "./schema";

/** Applies the registration store's migrations; replicas that start together share Kysely's migration lock. */
export async function migrateRelayDb(db: Kysely<RelaySchema>): Promise<number> {
  const migrator = new Migrator({
    db,
    migrationTableName: "relay_migrations",
    migrationLockTableName: "relay_migrations_lock",
    provider: {
      getMigrations: async () => ({
        "0001-baseline": baselineMigration,
        "0002-revoked-devices": revokedDevicesMigration,
      }),
    },
  });
  const result = await migrator.migrateToLatest();
  if (result.error !== undefined)
    throw new AppError("relay_db_migration_failed", { cause: result.error });
  return (
    result.results?.filter((migration) => migration.status === "Success")
      .length ?? 0
  );
}
