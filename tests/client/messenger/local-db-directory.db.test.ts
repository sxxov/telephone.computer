import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ExpoSqliteModule,
  localDatabaseDriver,
} from "../../../packages/client/messenger/src/db/driver";
import { openLocalDatabase } from "../../../packages/client/messenger/src/db/open";
import type { SqliteConnection } from "../../../packages/client/messenger/src/db/sqlite";
import { createPlatformBridge } from "../../../packages/client/messenger/src/native/bridge";
import { makeTempDir } from "../../support/tmp";
import { fileSqliteDriver } from "./sqlite-driver";

const LOCAL_DB_FILE = "telephone.computer.db";
const LEGACY_DB_FILE = "telephone-local.db";

type SqliteCall = {
  op: "open" | "remove";
  name: string;
  directory: string | undefined;
};

let root: string;
let opened: SqliteConnection[];

beforeEach(async () => {
  root = await makeTempDir("local-db-directory-");
  opened = [];
});

afterEach(async () => {
  for (const db of opened) await db.closeAsync();
  rmSync(root, { recursive: true, force: true });
});

/**
 * expo-sqlite 57 over bun:sqlite files, resolving a directory as its iOS
 * module does (SQLiteModule.swift `ensureDatabasePathExists`): it creates the
 * directory, decodes a file URL, and keeps a plain path as a URL string, so a
 * space stays percent-encoded.
 */
function fakeExpoSqlite(defaultDirectory: string) {
  const calls: SqliteCall[] = [];
  const resolve = (directory?: string): string => {
    const resolved =
      directory === undefined
        ? defaultDirectory
        : directory.startsWith("file:")
          ? fileURLToPath(directory)
          : encodeURI(directory);
    mkdirSync(resolved, { recursive: true });
    return resolved;
  };
  const sqlite: ExpoSqliteModule = {
    defaultDatabaseDirectory: defaultDirectory,
    openDatabaseAsync: async (
      name: string,
      _options?: undefined,
      directory?: string,
    ) => {
      calls.push({ op: "open", name, directory });
      const db = await fileSqliteDriver(resolve(directory)).open(name);
      opened.push(db);
      return db;
    },
    deleteDatabaseAsync: async (name: string, directory?: string) => {
      calls.push({ op: "remove", name, directory });
      await fileSqliteDriver(resolve(directory)).remove(name);
    },
  };
  return { sqlite, calls };
}

/** The generated platform bridge over a native module that sends `reply`. */
function platformAnswering(reply: () => Promise<string>) {
  let asked = 0;
  const platform = createPlatformBridge({
    callPlatform: async (method: string, request: string) => {
      expect(method).toBe("prepareLocalDatabaseDirectory");
      expect(JSON.parse(request)).toEqual({});
      asked += 1;
      return reply();
    },
  });
  return { platform, asked: () => asked };
}

function files(directory: string): string[] {
  return existsSync(directory) ? readdirSync(directory).sort() : [];
}

test("the local database, its WAL files and the retired legacy file stay in the directory iOS prepared", async () => {
  const library = join(root, "Library");
  const prepared = join(library, "Application Support", "local-database");
  const documents = join(root, "Documents", "SQLite");
  mkdirSync(prepared, { recursive: true });
  const { sqlite, calls } = fakeExpoSqlite(documents);
  // JSONSerialization escapes slashes; the bridge parses them back.
  const { platform, asked } = platformAnswering(async () =>
    JSON.stringify({ directory: prepared }).replaceAll("/", "\\/"),
  );

  const driver = await localDatabaseDriver(platform, sqlite);
  const db = await openLocalDatabase(driver);
  await db.runAsync(
    "INSERT INTO composer_drafts (draft_key, body, updated_at) VALUES (?, ?, ?)",
    "draft",
    "{}",
    "2026-10-14T00:00:00.000Z",
  );

  expect(asked()).toBe(1);
  expect(driver.path(LOCAL_DB_FILE)).toBe(join(prepared, LOCAL_DB_FILE));
  // Opening and the retired file's delete both name the prepared directory.
  expect(calls.map((call: r<SqliteCall>) => [call.op, call.name])).toEqual([
    ["open", LOCAL_DB_FILE],
    ["remove", LEGACY_DB_FILE],
  ]);
  for (const call of calls) {
    expect(call.directory).toStartWith("file:///");
    expect(fileURLToPath(call.directory ?? "")).toBe(prepared);
  }
  expect(files(prepared)).toEqual(
    expect.arrayContaining([
      LOCAL_DB_FILE,
      `${LOCAL_DB_FILE}-shm`,
      `${LOCAL_DB_FILE}-wal`,
    ]),
  );
  expect(files(prepared)).not.toContain(LEGACY_DB_FILE);
  expect(await db.getAllAsync("SELECT draft_key FROM composer_drafts")).toEqual(
    [{ draft_key: "draft" }],
  );
  // Nothing went to expo-sqlite's default directory or a percent-encoded one.
  expect(files(documents)).toEqual([]);
  expect(files(library)).toEqual(["Application Support"]);
});

test("a preparation that fails or answers no usable directory rejects before anything opens", async () => {
  const { sqlite, calls } = fakeExpoSqlite(join(root, "Documents", "SQLite"));

  const failing = platformAnswering(async () => {
    throw new Error("Protected storage is unavailable");
  });
  await expect(localDatabaseDriver(failing.platform, sqlite)).rejects.toThrow(
    "Protected storage is unavailable",
  );
  expect(failing.asked()).toBe(1);

  for (const reply of [
    "not json",
    "{}",
    '{"directory":""}',
    '{"directory":"/"}',
    '{"directory":"Library/Application Support/local-database"}',
    '{"directory":7}',
  ]) {
    const invalid = platformAnswering(async () => reply);
    await expect(localDatabaseDriver(invalid.platform, sqlite)).rejects.toThrow(
      "Invalid native prepareLocalDatabaseDirectory response",
    );
    expect(invalid.asked()).toBe(1);
  }
  expect(calls).toEqual([]);
  expect(files(root)).toEqual([]);
});

test("Android's answer keeps expo-sqlite's default directory", async () => {
  const documents = join(root, "files", "SQLite");
  const { sqlite, calls } = fakeExpoSqlite(documents);
  const { platform } = platformAnswering(async () => '{"directory":null}');

  const driver = await localDatabaseDriver(platform, sqlite);
  await openLocalDatabase(driver);

  expect(driver.path(LOCAL_DB_FILE)).toBe(`${documents}/${LOCAL_DB_FILE}`);
  expect(calls).toEqual([
    { op: "open", name: LOCAL_DB_FILE, directory: undefined },
    { op: "remove", name: LEGACY_DB_FILE, directory: undefined },
  ]);
  expect(files(documents)).toContain(LOCAL_DB_FILE);
});
