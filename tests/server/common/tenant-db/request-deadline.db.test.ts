import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import type { Client } from "@libsql/client";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { rm } from "node:fs/promises";
import { createManualClock } from "../../../support/clock";
import { makeTempDir } from "../../../support/tmp";

test("file tenants keep their shared local client and never use the request deadline", async () => {
  const directory = await makeTempDir("tenant-db-deadline-");
  const requests: Request[] = [];
  const pool = createTenantPool(
    await createFileTenantDbProvider(directory),
    createManualClock(1000),
    { capacity: 2, renewBeforeMs: 0, busyTimeoutMs: 250, requestTimeoutMs: 1 },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    createLogger({ service: "test", strict: true, sink: () => undefined }),
    (request) => {
      requests.push(request);
      return Promise.reject(new Error("A file tenant made a request"));
    },
  );
  const signal = new AbortController().signal;
  const clients: Client[] = [];
  try {
    await pool.migrate("tenant-1", 1, signal);
    await pool.write("tenant-1", signal, (db) =>
      db
        .insertInto("write_fences")
        .values({ chat_key: "chat-1", generation: 1 })
        .execute(),
    );
    const read = () =>
      pool.read("tenant-1", signal, async (db, client) => {
        clients.push(client);
        const timeout = await sql<{
          timeout: number;
        }>`PRAGMA busy_timeout`.execute(db);
        const fences = await db
          .selectFrom("write_fences")
          .select(["chat_key", "generation"])
          .execute();
        return { busyTimeout: timeout.rows[0]?.timeout, fences };
      });
    const expected = {
      kind: "ready" as const,
      value: {
        busyTimeout: 250,
        fences: [{ chat_key: "chat-1", generation: 1 }],
      },
    };
    expect(await read()).toEqual(expected);
    expect(await read()).toEqual(expected);
    expect(clients[1]).toBe(clients[0]);
    expect(requests).toEqual([]);
  } finally {
    try {
      await pool.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});
