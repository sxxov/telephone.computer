import * as ExpoSqlite from "expo-sqlite";
import { appPlatform } from "../native/app";
import { localDatabaseDriver } from "./driver";
import { eraseLocalDatabaseFile } from "./erase";
import { openLocalDatabase } from "./open";
import type { SqliteConnection } from "./sqlite";

let opened: Promise<SqliteConnection> | undefined;

const openDatabase = () =>
  localDatabaseDriver(appPlatform, ExpoSqlite).then(openLocalDatabase);

/**
 * The process's one connection to the local database, opened and migrated on
 * first use in the directory the platform prepared for it. A failed
 * preparation or open is not cached, so the next call tries again.
 */
export function localDatabase(): Promise<SqliteConnection> {
  opened ??= openDatabase().catch((error: unknown) => {
    opened = undefined;
    throw error;
  });
  return opened;
}

/**
 * Deletes the local database file and its sidecars (M10, P3-15). Whoever asks
 * for the database meanwhile waits for the erase and then gets a new, empty
 * one, so the app goes on with a fresh database.
 */
export async function eraseLocalDatabase(): Promise<void> {
  const previous = opened;
  const erased = (async () => {
    const connection = await previous?.catch(() => undefined);
    await eraseLocalDatabaseFile(
      await localDatabaseDriver(appPlatform, ExpoSqlite),
      connection,
    );
  })();
  const next = erased.then(openDatabase);
  opened = next;
  // A failed erase or open is not cached either; the erase's own failure reaches the caller below.
  next.catch(() => {
    if (opened === next) opened = undefined;
  });
  await erased;
}
