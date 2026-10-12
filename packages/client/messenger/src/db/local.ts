import {
  defaultDatabaseDirectory,
  deleteDatabaseAsync,
  openDatabaseAsync,
} from "expo-sqlite";
import { openLocalDatabase } from "./open";
import type { SqliteConnection, SqliteDriver } from "./sqlite";

const expoSqlite: SqliteDriver = {
  open: (name: string) => openDatabaseAsync(name),
  path: (name: string) => `${String(defaultDatabaseDirectory)}/${name}`,
  remove: (name: string) => deleteDatabaseAsync(name),
};

let opened: Promise<SqliteConnection> | undefined;

/**
 * The process's one connection to the local database, opened and migrated on
 * first use. A failed open is not cached, so the next call tries again.
 */
export function localDatabase(): Promise<SqliteConnection> {
  opened ??= openLocalDatabase(expoSqlite).catch((error: unknown) => {
    opened = undefined;
    throw error;
  });
  return opened;
}
