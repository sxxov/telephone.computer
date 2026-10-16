import type { SqliteConnection } from "../db/sqlite";

/** Where the searches a person made are kept between runs of the app. */
export interface RecentSearchPersistence {
  /** A scope's newest searches, newest first, at most `max`. */
  load(scope: string, max: number): Promise<readonly string[]>;
  /** Records a search as the newest of its scope and drops the scope's older ones past `max`. */
  save(scope: string, query: string, at: number, max: number): Promise<void>;
}

/** Recent searches in the app's local database (migration 4). */
export class SQLiteRecentSearchPersistence implements RecentSearchPersistence {
  readonly #db: SqliteConnection;

  constructor(db: SqliteConnection) {
    this.#db = db;
  }

  async load(scope: string, max: number): Promise<readonly string[]> {
    const rows = await this.#db.getAllAsync<{ query: string }>(
      `SELECT query FROM recent_searches WHERE scope = ?
        ORDER BY searched_at DESC, rowid DESC LIMIT ?`,
      scope,
      max,
    );
    return rows.map((row: r<{ query: string }>) => row.query);
  }

  async save(
    scope: string,
    query: string,
    at: number,
    max: number,
  ): Promise<void> {
    await this.#db.withExclusiveTransactionAsync(
      async (transaction: SqliteConnection) => {
        // A repeat in another case moves to the front under the case just typed.
        await transaction.runAsync(
          `INSERT INTO recent_searches (scope, query, searched_at) VALUES (?, ?, ?)
            ON CONFLICT (scope, query)
            DO UPDATE SET query = excluded.query, searched_at = excluded.searched_at`,
          scope,
          query,
          at,
        );
        await transaction.runAsync(
          `DELETE FROM recent_searches WHERE scope = ? AND rowid NOT IN (
            SELECT rowid FROM recent_searches WHERE scope = ?
              ORDER BY searched_at DESC, rowid DESC LIMIT ?)`,
          scope,
          scope,
          max,
        );
      },
    );
  }
}
