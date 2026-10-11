import { createClient } from "@libsql/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  makeControlDb,
  seedControlDb,
} from "../../../support/control-db-fixture";

test("a busy batch recovers its client and later batches still commit", async () => {
  const fixture = await makeControlDb(0);
  const locker = createClient({ url: fixture.url });
  const retryWaiting = Promise.withResolvers<void>();
  const releaseRetry = Promise.withResolvers<void>();
  try {
    await migrateControlDb(fixture.control.db);
    await seedControlDb(fixture.control);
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
    expect(fixture.control.db).not.toBe(initialDb);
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
