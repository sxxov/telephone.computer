import { createClient } from "@libsql/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  makeControlDb,
  seedControlDb,
} from "../../../support/control-db-fixture";

test("a busy batch replaces its native connection and later batches still commit", async () => {
  const fixture = await makeControlDb(0);
  const locker = createClient({ url: fixture.url });
  const retryWaiting = Promise.withResolvers<void>();
  const releaseRetry = Promise.withResolvers<void>();
  try {
    await migrateControlDb(fixture.control.db);
    await seedControlDb(fixture.control);
    // A temporary table lives only on the native connection that created it.
    await fixture.control.run(
      sql`CREATE TEMP TABLE connection_marker (id INTEGER)`,
    );
    await locker.execute("BEGIN IMMEDIATE");
    const initialDb = fixture.control.db;
    let attempts = 0;
    const write = fixture.control.withWriteRetry(
      () => {
        attempts++;
        return fixture.control.batch([
          fixture.control.db
            .updateTable("groups")
            .set({ access_epoch: sql`access_epoch + 1` })
            .where("id", "=", "group-1"),
        ]);
      },
      new AbortController().signal,
      {
        attempts: 2,
        random: () => 0.5,
        sleep: async (_ms: number, signal: r<AbortSignal>) => {
          signal.throwIfAborted();
          retryWaiting.resolve();
          await releaseRetry.promise;
        },
      },
    );
    void write.catch((error: unknown) => retryWaiting.reject(error));
    await retryWaiting.promise;
    expect(attempts).toBe(1);
    await locker.execute("COMMIT");
    releaseRetry.resolve();
    await write;
    expect(attempts).toBe(2);
    // The failed connection was replaced; the client's Kysely handle stays for its users.
    expect(fixture.control.db).toBe(initialDb);
    expect(
      (
        await fixture.control.run(
          sql`SELECT count(*) AS count FROM temp.sqlite_master WHERE name = 'connection_marker'`,
        )
      ).rows.map((row) => ({ ...row })),
    ).toEqual([{ count: 0 }]);
    expect(
      fixture.lines.some(
        (line) =>
          line.includes('"event":"sqlite.write_retry"') &&
          line.includes('"code":"SQLITE_BUSY"'),
      ),
    ).toBe(true);
    await fixture.control.withWriteRetry(
      () =>
        fixture.control.batch([
          fixture.control.db
            .updateTable("groups")
            .set({ access_epoch: sql`access_epoch + 1` })
            .where("id", "=", "group-1"),
        ]),
      new AbortController().signal,
    );
    expect(
      await fixture.control.db
        .selectFrom("groups")
        .select("access_epoch")
        .where("id", "=", "group-1")
        .executeTakeFirstOrThrow(),
    ).toEqual({ access_epoch: 2 });
    expect(
      (
        await sql<{ foreign_keys: number }>`PRAGMA foreign_keys`.execute(
          fixture.control.db,
        )
      ).rows,
    ).toEqual([{ foreign_keys: 1 }]);
    expect(
      (
        await sql<{ timeout: number }>`PRAGMA busy_timeout`.execute(
          fixture.control.db,
        )
      ).rows,
    ).toEqual([{ timeout: 0 }]);
  } finally {
    locker.close();
    releaseRetry.resolve();
    await fixture.cleanup();
  }
});

test("a write after a busy statement commits on a fresh connection instead of a poisoned one", async () => {
  const fixture = await makeControlDb(0);
  const locker = createClient({ url: fixture.url });
  const observer = createClient({ url: fixture.url });
  try {
    await migrateControlDb(fixture.control.db);
    await seedControlDb(fixture.control);
    await locker.execute("BEGIN IMMEDIATE");
    const busy = fixture.control.run(
      sql`UPDATE groups SET access_epoch = access_epoch + 1 WHERE id = 'group-1'`,
    );
    await expect(busy).rejects.toMatchObject({ code: "SQLITE_BUSY" });
    await locker.execute("COMMIT");
    // Another request's write between a failure and its retry: on the failed native
    // connection it would hold the write lock in an open transaction and be lost later.
    await fixture.control.run(
      sql`UPDATE groups SET access_epoch = access_epoch + 10 WHERE id = 'group-1'`,
    );
    const committed = await observer.execute(
      "SELECT access_epoch FROM groups WHERE id = 'group-1'",
    );
    expect(committed.rows.map((row) => row["access_epoch"])).toEqual([10]);
    const other = await observer.transaction("write");
    await other.rollback();
  } finally {
    locker.close();
    observer.close();
    await fixture.cleanup();
  }
});
