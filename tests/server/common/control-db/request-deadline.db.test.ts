import { openControlDb } from "@server/common/control-db/client";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { makeControlDbFile } from "../../../support/control-db-file";

test("a file control DB keeps its local behaviour and never uses the request deadline", async () => {
  const file = await makeControlDbFile();
  const requests: Request[] = [];
  const logger = createLogger({ service: "api", strict: true });
  const control = await openControlDb(
    { url: file.url, busyTimeoutMs: 250, requestTimeoutMs: 1, logger },
    (request) => {
      requests.push(request);
      return Promise.reject(new Error("A file control DB made a request"));
    },
  );
  try {
    await control.withWriteRetry(
      () =>
        control.batch([
          sql`CREATE TABLE deadline_probe (id INTEGER PRIMARY KEY)`,
          sql`INSERT INTO deadline_probe VALUES (1)`,
        ]),
      new AbortController().signal,
    );
    expect(
      (
        await sql<{
          id: number;
        }>`SELECT id FROM deadline_probe`.execute(control.db)
      ).rows,
    ).toEqual([{ id: 1 }]);
    expect(
      (await control.run(sql`PRAGMA busy_timeout`)).rows.map((row) => ({
        ...row,
      })),
    ).toEqual([{ timeout: 250 }]);
    expect(requests).toEqual([]);
  } finally {
    try {
      await control.close();
    } finally {
      await file.cleanup();
    }
  }
});
