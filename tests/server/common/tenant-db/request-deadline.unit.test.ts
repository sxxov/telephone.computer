import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { AppError } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { afterEach, expect, test } from "bun:test";
import { sql } from "kysely";
import { createManualClock } from "../../../support/clock";

const DEADLINE_MS = 50;
// Timer and scheduler slack on a loaded CI host; far below any stall the deadline replaces.
const MARGIN_MS = 500;
const REMOTE_URL = "libsql://tenant.example.test";

type Pool = ReturnType<typeof createTenantPool>;
type PipelineBody = {
  requests: { type: string; stmt?: { sql: string } }[];
};

const opened: Pool[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((pool) => pool.close()));
});

function integer(value: number) {
  return { type: "integer", value: String(value) };
}

// The admitted schema at version 1, then one row for any other query.
function rowsFor(statement: string) {
  if (statement.includes("sqlite_master"))
    return { cols: ["count"], rows: [[integer(1)]] };
  if (statement.includes("schema_migrations"))
    return {
      cols: ["version", "min_supported"],
      rows: [[integer(1), integer(1)]],
    };
  return { cols: ["ok"], rows: [[integer(1)]] };
}

function pipelineResponse(body: r<PipelineBody>) {
  const results = body.requests.map(({ type, stmt }) => {
    if (stmt === undefined) return { type: "ok", response: { type } };
    const { cols, rows } = rowsFor(stmt.sql);
    return {
      type: "ok",
      response: {
        type,
        result: {
          cols: cols.map((name) => ({ name, decltype: null })),
          rows,
          affected_row_count: 0,
          last_insert_rowid: null,
        },
      },
    };
  });
  return Response.json({ baton: null, base_url: null, results });
}

// A tenant DB over HTTP that answers the schema check and stalls every request whose body matches `stalls`.
function tenantServer(stalls: (body: string) => boolean) {
  const stalled: Request[] = [];
  let pending = 0;
  async function request(input: Request): Promise<Response> {
    const body = await input.text();
    if (!stalls(body))
      return pipelineResponse(JSON.parse(body) as PipelineBody);
    stalled.push(input);
    pending++;
    const settled = Promise.withResolvers<Response>();
    input.signal.addEventListener(
      "abort",
      () => {
        pending--;
        settled.reject(input.signal.reason);
      },
      { once: true },
    );
    return settled.promise;
  }
  return { request, stalled, pending: () => pending };
}

const probes = (body: string) => body.includes("probe");

function openPool(
  request: (input: Request) => Promise<Response>,
  requestTimeoutMs = DEADLINE_MS,
  url = REMOTE_URL,
) {
  const lines: string[] = [];
  const logger = createLogger({
    service: "test",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
    },
  });
  const pool = createTenantPool(
    {
      resolve: async () => ({
        url,
        authToken: "synthetic",
        expiresAt: Number.POSITIVE_INFINITY,
      }),
    },
    createManualClock(1000),
    { capacity: 2, renewBeforeMs: 0, busyTimeoutMs: 0, requestTimeoutMs },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    logger,
    request,
  );
  opened.push(pool);
  return {
    pool,
    errors: () =>
      lines
        .map((line) => JSON.parse(line) as { level: string })
        .filter((line) => line.level === "error"),
  };
}

async function timedFailure(work: Promise<unknown>) {
  const started = performance.now();
  const error = await work.then(
    () => undefined,
    (failure: unknown) => failure,
  );
  return { error, elapsedMs: performance.now() - started };
}

function expectTimeout(
  failure: r<Awaited<ReturnType<typeof timedFailure>>>,
  errors: readonly unknown[],
  kind: "read" | "write",
) {
  expect(failure.error).toBeInstanceOf(AppError);
  expect(failure.error).toMatchObject({ code: "tenant_db_timeout" });
  expect((failure.error as AppError).cause).toMatchObject({
    name: "TimeoutError",
  });
  expect(failure.elapsedMs).toBeGreaterThanOrEqual(DEADLINE_MS - 1);
  expect(failure.elapsedMs).toBeLessThan(DEADLINE_MS + MARGIN_MS);
  expect(errors).toEqual([
    {
      level: "error",
      service: "test",
      event: "tenant.request_timeout",
      tenantId: "tenant-1",
      kind,
      errorClass: "TimeoutError",
      durationMs: DEADLINE_MS,
    },
  ]);
}

test("a stalled remote tenant query fails at the deadline and leaves nothing pending", async () => {
  const server = tenantServer(probes);
  const { pool, errors } = openPool(server.request);
  const failure = await timedFailure(
    pool.read("tenant-1", new AbortController().signal, (db) =>
      sql`SELECT 'probe'`.execute(db),
    ),
  );
  expectTimeout(failure, errors(), "read");
  expect(server.stalled).toHaveLength(1);
  expect(server.stalled[0]?.signal.aborted).toBe(true);
  expect(server.stalled[0]?.signal.reason).toMatchObject({
    name: "TimeoutError",
  });
  expect(server.pending()).toBe(0);
  // Nothing holds the client, so the pool drains at once.
  await pool.close();
});

test("a stalled schema check when a remote client opens fails at the same deadline", async () => {
  const server = tenantServer(() => true);
  const { pool, errors } = openPool(server.request);
  let called = false;
  const failure = await timedFailure(
    pool.read("tenant-1", new AbortController().signal, async () => {
      called = true;
    }),
  );
  expectTimeout(failure, errors(), "read");
  expect(called).toBe(false);
  expect(server.pending()).toBe(0);
});

test("a caller's shorter signal ends its remote query with the caller's reason", async () => {
  const server = tenantServer(probes);
  const { pool, errors } = openPool(server.request, 60_000);
  const caller = AbortSignal.timeout(DEADLINE_MS);
  const failure = await timedFailure(
    pool.read("tenant-1", caller, (db) => sql`SELECT 'probe'`.execute(db)),
  );
  expect(failure.error).toBe(caller.reason);
  expect(failure.elapsedMs).toBeLessThan(DEADLINE_MS + MARGIN_MS);
  expect(server.stalled[0]?.signal.reason).toBe(caller.reason);
  expect(server.pending()).toBe(0);
  expect(errors()).toEqual([]);
  // The tenant stays usable for the next caller.
  expect(
    await pool.read("tenant-1", new AbortController().signal, async (db) => {
      const result = await sql<{ ok: number }>`SELECT 1 AS ok`.execute(db);
      return result.rows;
    }),
  ).toEqual({ kind: "ready", value: [{ ok: 1 }] });
});

test("a timed-out remote write is an unknown outcome that is never retried", async () => {
  const server = tenantServer(probes);
  const { pool, errors } = openPool(server.request);
  let attempts = 0;
  let sleeps = 0;
  const failure = await timedFailure(
    pool.write(
      "tenant-1",
      new AbortController().signal,
      (_db, client) => {
        attempts++;
        return client.batch(["INSERT INTO probe VALUES (1)"], "write");
      },
      {
        attempts: 3,
        sleep: async () => {
          sleeps++;
        },
      },
    ),
  );
  expectTimeout(failure, errors(), "write");
  expect({ attempts, sleeps, stalled: server.stalled.length }).toEqual({
    attempts: 1,
    sleeps: 0,
    stalled: 1,
  });
  expect(server.pending()).toBe(0);
});

test("the pool rejects request deadlines and transports it cannot bound", async () => {
  const never = () => new Promise<Response>(() => {});
  for (const requestTimeoutMs of [0, -1, 1.5, Number.POSITIVE_INFINITY])
    expect(() => openPool(never, requestTimeoutMs)).toThrow(RangeError);
  for (const url of ["wss://tenant.example.test", "ws://127.0.0.1:8080"]) {
    const { pool } = openPool(never, DEADLINE_MS, url);
    await expect(
      pool.read("tenant-1", new AbortController().signal, async () => 1),
    ).rejects.toThrow(RangeError);
  }
});
