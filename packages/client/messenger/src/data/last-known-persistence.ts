import type { SqliteConnection } from "../db/sqlite";

/** One kept entry: `q:` and a query's key, or `rows:` and a native group's name; its JSON. */
export type LastKnownEntry = { readonly entry: string; readonly value: string };

/** Where the phone's last-known display data is kept between runs (migration 7). */
export interface LastKnownPersistence {
  /** What this build wrote; entries another build wrote are removed. */
  load(appVersion: string): Promise<readonly LastKnownEntry[]>;
  save(entry: string, value: string, appVersion: string): Promise<void>;
  /** Removes every entry whose name starts with `prefix`. */
  removePrefix(prefix: string): Promise<void>;
}

/** Last-known display data in the app's local database (migration 7). */
export class SQLiteLastKnownPersistence implements LastKnownPersistence {
  readonly #db: SqliteConnection;

  constructor(db: SqliteConnection) {
    this.#db = db;
  }

  async load(appVersion: string): Promise<readonly LastKnownEntry[]> {
    await this.#db.runAsync(
      "DELETE FROM last_known WHERE app_version <> ?",
      appVersion,
    );
    return this.#db.getAllAsync<LastKnownEntry>(
      "SELECT entry, value FROM last_known",
    );
  }

  async save(entry: string, value: string, appVersion: string): Promise<void> {
    await this.#db.runAsync(
      `INSERT INTO last_known (entry, value, app_version) VALUES (?, ?, ?)
        ON CONFLICT (entry)
        DO UPDATE SET value = excluded.value, app_version = excluded.app_version`,
      entry,
      value,
      appVersion,
    );
  }

  async removePrefix(prefix: string): Promise<void> {
    await this.#db.runAsync(
      "DELETE FROM last_known WHERE substr(entry, 1, ?) = ?",
      prefix.length,
      prefix,
    );
  }
}
