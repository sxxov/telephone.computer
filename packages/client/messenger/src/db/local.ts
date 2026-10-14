import * as ExpoSqlite from "expo-sqlite";
import { appPlatform } from "../native/app";
import { localDatabaseDriver } from "./driver";
import { openLocalDatabase } from "./open";
import type { SqliteConnection } from "./sqlite";

let opened: Promise<SqliteConnection> | undefined;

/**
 * The process's one connection to the local database, opened and migrated on
 * first use in the directory the platform prepared for it. A failed
 * preparation or open is not cached, so the next call tries again.
 */
export function localDatabase(): Promise<SqliteConnection> {
  opened ??= localDatabaseDriver(appPlatform, ExpoSqlite)
    .then(openLocalDatabase)
    .catch((error: unknown) => {
      opened = undefined;
      throw error;
    });
  return opened;
}
