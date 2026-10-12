type SqlValue = string | number | null;

/** The part of expo-sqlite's SQLiteDatabase the app uses; tests pass a fake. */
export interface SqliteConnection {
  execAsync(source: string): Promise<void>;
  runAsync(
    source: string,
    ...params: readonly SqlValue[]
  ): Promise<{ changes: number }>;
  getFirstAsync<T>(
    source: string,
    ...params: readonly SqlValue[]
  ): Promise<T | null>;
  getAllAsync<T>(source: string, ...params: readonly SqlValue[]): Promise<T[]>;
  withExclusiveTransactionAsync(
    task: (transaction: SqliteConnection) => Promise<void>,
  ): Promise<void>;
  closeAsync(): Promise<void>;
}

/** Opens and deletes database files in the app's database directory. */
export interface SqliteDriver {
  open(name: string): Promise<SqliteConnection>;
  /** Absolute path of a database file, for ATTACH. */
  path(name: string): string;
  /** Deletes a database file; fails when it does not exist. */
  remove(name: string): Promise<void>;
}
