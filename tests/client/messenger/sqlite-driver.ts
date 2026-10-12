import { Database } from "bun:sqlite";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import type {
  SqliteConnection,
  SqliteDriver,
} from "../../../packages/client/messenger/src/db/sqlite";

type SqlValue = string | number | null;

function connection(db: Database): SqliteConnection {
  const self: SqliteConnection = {
    execAsync: async (source: string) => {
      db.exec(source);
    },
    runAsync: async (source: string, ...params: readonly SqlValue[]) => ({
      changes: db.run(source, [...params]).changes,
    }),
    getFirstAsync: async <T>(source: string, ...params: readonly SqlValue[]) =>
      db.query<T, SqlValue[]>(source).get(...params),
    getAllAsync: async <T>(source: string, ...params: readonly SqlValue[]) =>
      db.query<T, SqlValue[]>(source).all(...params),
    withExclusiveTransactionAsync: async (
      task: (transaction: SqliteConnection) => Promise<void>,
    ) => {
      db.exec("BEGIN EXCLUSIVE");
      try {
        await task(self);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    closeAsync: async () => {
      db.close();
    },
  };
  return self;
}

/** expo-sqlite's file behaviour over bun:sqlite files in one directory. */
export function fileSqliteDriver(directory: string): SqliteDriver {
  return {
    open: async (name: string) =>
      connection(new Database(join(directory, name))),
    path: (name: string) => join(directory, name),
    // Like expo-sqlite: only the main file is deleted, and a missing one fails.
    remove: async (name: string) => {
      const path = join(directory, name);
      if (!existsSync(path)) throw new Error(`Database ${path} not found`);
      rmSync(path);
    },
  };
}
