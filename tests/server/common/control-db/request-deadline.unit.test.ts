import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { AppError } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { afterEach, expect, test } from "bun:test";
import { sql } from "kysely";

const DEADLINE_MS = 50;
// Timer and scheduler slack on a loaded CI host; far below any stall the deadline replaces.
const MARGIN_MS = 500;
const REMOTE_URL = "libsql://control.example.test";

const opened: ControlDb[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((control) => control.close()));
});

// A request the server never answers: like fetch, it settles only when its signal aborts.
function stalledServer(stallBody = false) {
  const requests: Request[] = [];
  let pending = 0;
  function request(input: Request): Promise<Response> {
    requests.push(input);
    pending++;
    const settled = Promise.withResolvers<Response>();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        input.signal.addEventListener(
          "abort",
          () => {
            pending--;
            if (stallBody) controller.error(input.signal.reason);
            else settled.reject(input.signal.reason);
          },
          { once: true },
        );
      },
    });
    if (stallBody) settled.resolve(new Response(body, { status: 200 }));
    return settled.promise;
  }
  return { request, requests, pending: () => pending };
}

async function openRemote(
  request: (input: Request) => Promise<Response>,
  requestTimeoutMs = DEADLINE_MS,
) {
  const lines: string[] = [];
  const logger = createLogger({
    service: "api",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
    },
  });
  const control = await openControlDb(
    { url: REMOTE_URL, authToken: "synthetic", requestTimeoutMs, logger },
    request,
  );
  opened.push(control);
  return { control, lines };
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
  lines: readonly string[],
) {
  expect(failure.error).toBeInstanceOf(AppError);
  expect(failure.error).toMatchObject({ code: "control_db_timeout" });
  expect((failure.error as AppError).cause).toMatchObject({
    name: "TimeoutError",
  });
  expect(failure.elapsedMs).toBeGreaterThanOrEqual(DEADLINE_MS - 1);
  expect(failure.elapsedMs).toBeLessThan(DEADLINE_MS + MARGIN_MS);
  expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
    {
      level: "error",
      service: "api",
      event: "db.request_timeout",
      errorClass: "TimeoutError",
      durationMs: DEADLINE_MS,
    },
  ]);
}

test("a stalled remote query fails at the deadline and cancels its request", async () => {
  const server = stalledServer();
  const { control, lines } = await openRemote(server.request);
  const failure = await timedFailure(control.run(sql`SELECT 1`));
  expectTimeout(failure, lines);
  expect(server.requests).toHaveLength(1);
  expect(server.requests[0]?.signal.aborted).toBe(true);
  expect(server.requests[0]?.signal.reason).toMatchObject({
    name: "TimeoutError",
  });
  expect(server.pending()).toBe(0);
});

test("Kysely queries on the control DB carry the same deadline", async () => {
  const server = stalledServer();
  const { control, lines } = await openRemote(server.request);
  const failure = await timedFailure(sql`SELECT 1`.execute(control.db));
  expectTimeout(failure, lines);
  expect(server.pending()).toBe(0);
});

test("a response body that stalls after its headers fails at the deadline", async () => {
  const server = stalledServer(true);
  const { control, lines } = await openRemote(server.request);
  const failure = await timedFailure(control.run(sql`SELECT 1`));
  expectTimeout(failure, lines);
  expect(server.requests[0]?.signal.aborted).toBe(true);
});

test("a timed-out write is an unknown outcome that withWriteRetry does not retry", async () => {
  const server = stalledServer();
  const { control, lines } = await openRemote(server.request);
  let attempts = 0;
  let sleeps = 0;
  const failure = await timedFailure(
    control.withWriteRetry(
      () => {
        attempts++;
        return control.batch([sql`UPDATE groups SET access_epoch = 1`]);
      },
      new AbortController().signal,
      {
        attempts: 3,
        sleep: async () => {
          sleeps++;
        },
      },
    ),
  );
  expectTimeout(failure, lines);
  expect({ attempts, sleeps, requests: server.requests.length }).toEqual({
    attempts: 1,
    sleeps: 0,
    requests: 1,
  });
});

test("a response inside the deadline returns its rows", async () => {
  const requests: Request[] = [];
  const { control, lines } = await openRemote(async (input) => {
    requests.push(input);
    const body = (await input.json()) as { requests: { type: string }[] };
    const results = body.requests.map(({ type }) => ({
      type: "ok",
      response:
        type === "execute"
          ? {
              type,
              result: {
                cols: [{ name: "ok", decltype: null }],
                rows: [[{ type: "integer", value: "1" }]],
                affected_row_count: 0,
                last_insert_rowid: null,
              },
            }
          : { type },
    }));
    return Response.json({ baton: null, base_url: null, results });
  }, 1000);
  const result = await control.run(sql`SELECT 1 AS ok`);
  expect(result.rows[0]?.ok).toBe(1);
  expect(new URL(requests[0]?.url ?? "").pathname).toBe("/v2/pipeline");
  expect(requests[0]?.headers.get("authorization")).toBe("Bearer synthetic");
  expect(lines).toEqual([]);
});

test("open rejects transports and deadlines it cannot bound", async () => {
  const logger = createLogger({ service: "api", strict: true });
  const never = () => new Promise<Response>(() => {});
  for (const url of ["wss://control.example.test", "ws://127.0.0.1:8080"])
    await expect(openControlDb({ url, logger }, never)).rejects.toThrow(
      RangeError,
    );
  for (const requestTimeoutMs of [0, -1, 1.5, Number.POSITIVE_INFINITY])
    await expect(
      openControlDb({ url: REMOTE_URL, requestTimeoutMs, logger }, never),
    ).rejects.toThrow(RangeError);
});
