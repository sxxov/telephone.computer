import { migrations } from "./migrations";
import type { SqliteConnection, SqliteDriver } from "./sqlite";

/** The app's one local database: filters, drafts and pending operations. */
export const LOCAL_DB_FILE = "telephone.computer.db";

async function inTransaction(
  db: SqliteConnection,
  version: number,
  work: () => Promise<void>,
): Promise<void> {
  await db.execAsync("BEGIN IMMEDIATE;");
  try {
    await work();
    // A pragma takes no bound parameters; version is a step index from code.
    await db.execAsync(`PRAGMA user_version = ${String(version)};`);
    await db.execAsync("COMMIT;");
  } catch (error) {
    await db.execAsync("ROLLBACK;");
    throw error;
  }
}

/**
 * Applies the steps after the stored `user_version`. A database written by a
 * newer app keeps its version: steps only add, so this app can still use it.
 */
async function migrate(
  db: SqliteConnection,
  driver: SqliteDriver,
): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>(
    "PRAGMA user_version;",
  );
  const current = row?.user_version ?? 0;
  for (const [index, step] of migrations.entries()) {
    if (index < current) continue;
    await step(db, driver, (work: () => Promise<void>) =>
      inTransaction(db, index + 1, work),
    );
  }
}

/**
 * Deletes the files a migration retired. Attaching first recreates a file an
 * interrupted earlier run already deleted, so the delete always finds one and
 * any failure it reports is real; leaving WAL also removes the -wal file.
 */
async function removeRetiredFiles(
  db: SqliteConnection,
  driver: SqliteDriver,
): Promise<void> {
  const rows = await db.getAllAsync<{ name: string }>(
    "SELECT name FROM pending_file_removals ORDER BY name;",
  );
  for (const { name } of rows) {
    await db.runAsync("ATTACH DATABASE ? AS retired", driver.path(name));
    try {
      await db.execAsync("PRAGMA retired.journal_mode = DELETE;");
    } finally {
      await db.execAsync("DETACH DATABASE retired;");
    }
    await driver.remove(name);
    await db.runAsync("DELETE FROM pending_file_removals WHERE name = ?", name);
  }
}

/** Opens the local database and brings it to the current schema. */
export async function openLocalDatabase(
  driver: SqliteDriver,
): Promise<SqliteConnection> {
  const db = await driver.open(LOCAL_DB_FILE);
  try {
    await db.execAsync("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    await migrate(db, driver);
    await removeRetiredFiles(db, driver);
    return db;
  } catch (error) {
    await db.closeAsync();
    throw error;
  }
}
