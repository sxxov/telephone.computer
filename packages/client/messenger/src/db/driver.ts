import type { createPlatformBridge } from "../native/bridge";
import type { SqliteConnection, SqliteDriver } from "./sqlite";

/** The platform call that makes the local database's directory ready. */
export type LocalDatabasePlatform = Pick<
  ReturnType<typeof createPlatformBridge>,
  "prepareLocalDatabaseDirectory"
>;

/** The parts of expo-sqlite the local database uses; tests pass a fake. */
export interface ExpoSqliteModule {
  readonly defaultDatabaseDirectory: string;
  openDatabaseAsync(
    name: string,
    options?: undefined,
    directory?: string,
  ): Promise<SqliteConnection>;
  deleteDatabaseAsync(name: string, directory?: string): Promise<void>;
}

/** A file URL for an absolute path, each segment percent-encoded. */
function fileUrl(path: string): string {
  return `file://${path.split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * expo-sqlite in the directory the platform prepared for the local database
 * (C102): on iOS one in Application Support, excluded from backup and readable
 * after the first unlock, instead of expo-sqlite's default `Documents/SQLite`,
 * which device and iCloud backups include. Android answers no directory and
 * keeps the default, which its backup rules already exclude. A failed
 * preparation rejects, so nothing opens in a directory that was not prepared.
 */
export async function localDatabaseDriver(
  platform: r<LocalDatabasePlatform>,
  sqlite: r<ExpoSqliteModule>,
): Promise<SqliteDriver> {
  const { directory } = await platform.prepareLocalDatabaseDirectory({});
  if (directory === null)
    return {
      open: (name: string) => sqlite.openDatabaseAsync(name),
      path: (name: string) => `${sqlite.defaultDatabaseDirectory}/${name}`,
      remove: (name: string) => sqlite.deleteDatabaseAsync(name),
    };
  // expo-sqlite on iOS reads its path as a URL string, so a plain path keeps
  // "Application Support" percent-encoded and opens a different directory;
  // a file URL decodes to this one. ATTACH takes the plain path.
  const location = fileUrl(directory);
  return {
    open: (name: string) => sqlite.openDatabaseAsync(name, undefined, location),
    path: (name: string) => `${directory}/${name}`,
    remove: (name: string) => sqlite.deleteDatabaseAsync(name, location),
  };
}
