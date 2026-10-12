import { AppError } from "@server/common/platform/errors";
import { withFetchDeadline } from "@server/common/platform/fetch-deadline";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";

const DEADLINE_MS = 50;
// Timer and scheduler slack on a loaded CI host; far below any stall the deadline replaces.
const MARGIN_MS = 500;

// A server that never answers: like fetch, each request settles only when its signal aborts.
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

function captureLogs() {
  const lines: string[] = [];
  const logger = createLogger({
    service: "test",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
    },
  });
  return {
    logger,
    events: () => lines.map((line) => JSON.parse(line) as unknown),
  };
}

function probe() {
  return new Request("http://db.example.test/v2/pipeline", {
    method: "POST",
    body: '{"requests":[]}',
  });
}

async function timedFailure(work: Promise<unknown>) {
  const started = performance.now();
  const error = await work.then(
    () => undefined,
    (failure: unknown) => failure,
  );
  return { error, elapsedMs: performance.now() - started };
}

test("a stalled request fails at the deadline with the given code and is cancelled", async () => {
  const server = stalledServer();
  const logs = captureLogs();
  const request = withFetchDeadline(server.request, {
    timeoutMs: DEADLINE_MS,
    code: "probe_db_timeout",
    event: "probe.request_timeout",
    logger: logs.logger,
    fields: { tenantId: "tenant-1" },
  });
  const failure = await timedFailure(request(probe()));
  expect(failure.error).toBeInstanceOf(AppError);
  expect(failure.error).toMatchObject({ code: "probe_db_timeout" });
  expect((failure.error as AppError).cause).toMatchObject({
    name: "TimeoutError",
  });
  expect(failure.elapsedMs).toBeGreaterThanOrEqual(DEADLINE_MS - 1);
  expect(failure.elapsedMs).toBeLessThan(DEADLINE_MS + MARGIN_MS);
  expect(logs.events()).toEqual([
    {
      level: "error",
      service: "test",
      event: "probe.request_timeout",
      tenantId: "tenant-1",
      errorClass: "TimeoutError",
      durationMs: DEADLINE_MS,
    },
  ]);
  expect(server.requests).toHaveLength(1);
  expect(server.requests[0]?.signal.aborted).toBe(true);
  expect(server.pending()).toBe(0);
});

test("a response body that stalls after its headers fails at the deadline", async () => {
  const server = stalledServer(true);
  const logs = captureLogs();
  const request = withFetchDeadline(server.request, {
    timeoutMs: DEADLINE_MS,
    code: "probe_db_timeout",
    event: "probe.request_timeout",
    logger: logs.logger,
  });
  const failure = await timedFailure(request(probe()));
  expect(failure.error).toMatchObject({ code: "probe_db_timeout" });
  expect(failure.elapsedMs).toBeLessThan(DEADLINE_MS + MARGIN_MS);
  expect(server.pending()).toBe(0);
});

test("a caller's signal ends the request first and keeps the caller's reason", async () => {
  const server = stalledServer();
  const logs = captureLogs();
  const caller = new AbortController();
  const request = withFetchDeadline(server.request, {
    timeoutMs: 60_000,
    code: "probe_db_timeout",
    event: "probe.request_timeout",
    logger: logs.logger,
    signal: caller.signal,
  });
  const pending = timedFailure(request(probe()));
  const reason = new Error("caller deadline");
  caller.abort(reason);
  const failure = await pending;
  expect(failure.error).toBe(reason);
  expect(failure.elapsedMs).toBeLessThan(MARGIN_MS);
  expect(server.requests[0]?.signal.reason).toBe(reason);
  expect(server.pending()).toBe(0);
  expect(logs.events()).toEqual([]);
});

test("a response inside the deadline keeps its status, headers and body", async () => {
  const logs = captureLogs();
  const seen: Request[] = [];
  const request = withFetchDeadline(
    async (input) => {
      seen.push(input);
      return new Response(await input.text(), {
        status: 201,
        headers: { "x-probe": "1" },
      });
    },
    {
      timeoutMs: 1000,
      code: "probe_db_timeout",
      event: "probe.request_timeout",
      logger: logs.logger,
    },
  );
  const response = await request(probe());
  expect(response.status).toBe(201);
  expect(response.headers.get("x-probe")).toBe("1");
  expect(await response.text()).toBe('{"requests":[]}');
  expect(seen[0]?.method).toBe("POST");
  expect(seen[0]?.url).toBe("http://db.example.test/v2/pipeline");
  expect(logs.events()).toEqual([]);
});

test("other failures pass through unchanged and are not logged as timeouts", async () => {
  const logs = captureLogs();
  const failure = new TypeError("connection refused");
  const request = withFetchDeadline(() => Promise.reject(failure), {
    timeoutMs: 1000,
    code: "probe_db_timeout",
    event: "probe.request_timeout",
    logger: logs.logger,
  });
  expect((await timedFailure(request(probe()))).error).toBe(failure);
  expect(logs.events()).toEqual([]);
});
