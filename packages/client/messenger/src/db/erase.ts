import { LOCAL_DB_FILE } from "./open";
import type { SqliteConnection, SqliteDriver } from "./sqlite";

/**
 * Deletes the app's local database (M10, P3-15): drafts, local filters,
 * pending operations and the change feed's cursors. expo-sqlite deletes only
 * the main file, so the connection leaves WAL first, which removes the -wal
 * file (the one that holds rows), and closes; then the file goes. `open` is
 * the process's connection, closed here; a database not opened in this run is
 * opened first, so there is a connection to leave WAL with.
 */
export async function eraseLocalDatabaseFile(
  driver: SqliteDriver,
  open: SqliteConnection | undefined,
): Promise<void> {
  const db = open ?? (await driver.open(LOCAL_DB_FILE));
  try {
    await db.execAsync("PRAGMA journal_mode = DELETE;");
  } finally {
    await db.closeAsync();
  }
  await driver.remove(LOCAL_DB_FILE);
}
