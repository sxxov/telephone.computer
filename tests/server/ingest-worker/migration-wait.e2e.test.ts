import { AppError } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { createApiClient } from "@server/ingest-worker/adapters/api-client";
import {
  API_RETRY_ATTEMPTS,
  COMMIT_MIGRATION_RETRY_MS,
} from "@server/ingest-worker/limits";
import type { WindowState } from "@server/ingest-worker/pipeline";
import { commitStep } from "@server/ingest-worker/pipeline/commit";
import { expect, test } from "bun:test";
import { createManualClock } from "../../support/clock";
import {
  commitRequest,
  fakeExtraction,
  windowSources,
} from "../../support/commit-results";
import { CONTEXT_SCOPE } from "../../support/worker-device";

type Answer = { status: number; body: string; retryAfter?: string };

const MIGRATING = JSON.stringify({ kind: "schema_migrating" });
const WINDOW = {
  chatKey: "c".repeat(64),
  fromSeq: 1,
  throughSeq: 4,
  messageCount: 4,
  digest: "d".repeat(64),
};
const BODY = commitRequest(
  WINDOW,
  { leaseGeneration: 1, fenceGeneration: 1 },
  fakeExtraction(WINDOW, windowSources(WINDOW), "wait"),
);

/** The API's private listener, answering each commit with the next scripted answer (the last one repeats). */
function fakeApi(answers: readonly Answer[]) {
  const paths: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const answer = answers[Math.min(paths.length, answers.length - 1)]!;
      paths.push(new URL(request.url).pathname);
      return new Response(answer.body, {
        status: answer.status,
        headers: {
          "content-type": "application/json",
          ...(answer.retryAfter === undefined
            ? {}
            : { "retry-after": answer.retryAfter }),
        },
      });
    },
  });
  return { origin: `http://127.0.0.1:${server.port}`, paths, server };
}

/**
 * The worker's client on a manual clock: each migration wait is recorded and
 * passes at once. `onLine` sees each log line.
 */
function client(
  origin: string,
  migrationWaitMs: number,
  onLine: (line: string) => void = () => undefined,
) {
  const clock = createManualClock(0);
  const waits: number[] = [];
  const api = createApiClient({
    baseUrl: origin,
    jobId: "job-1",
    capability: "capability",
    policy: {
      timeoutMs: 5000,
      retryAttempts: API_RETRY_ATTEMPTS,
      retryBaseMs: 1,
      retryMaxMs: 1,
      migrationWaitMs,
      migrationRetryMs: COMMIT_MIGRATION_RETRY_MS,
    },
    logger: createLogger({ service: "test", strict: true, sink: onLine }),
    clock,
    sleep: async (ms, signal) => {
      signal.throwIfAborted();
      waits.push(ms);
      clock.advance(ms);
    },
  });
  return { api, waits };
}

test("a commit to a migrating tenant waits each Retry-After until the bound, the last wait cut to fit, then answers schema_migrating", async () => {
  const fake = fakeApi([{ status: 503, body: MIGRATING, retryAfter: "1" }]);
  try {
    const { api, waits } = client(fake.origin, 3500);
    expect(await api.commit(BODY, new AbortController().signal)).toEqual({
      kind: "schema_migrating",
      retryAfterMs: 1000,
    });
    expect(waits).toEqual([1000, 1000, 1000, 500]);
    expect(fake.paths).toEqual(
      Array.from({ length: 5 }, () => "/internal/v2/jobs/job-1/commit"),
    );
  } finally {
    await fake.server.stop(true);
  }
});

test("an answer without a usable Retry-After waits the API's own wait, and the commit lands once the tenant has migrated", async () => {
  const fake = fakeApi([
    { status: 503, body: MIGRATING },
    { status: 503, body: MIGRATING, retryAfter: "0" },
    { status: 503, body: MIGRATING, retryAfter: "soon" },
    { status: 200, body: JSON.stringify({ kind: "committed" }) },
  ]);
  try {
    const { api, waits } = client(fake.origin, 600_000);
    expect(await api.commit(BODY, new AbortController().signal)).toEqual({
      kind: "committed",
    });
    expect(waits).toEqual(
      Array.from({ length: 3 }, () => COMMIT_MIGRATION_RETRY_MS),
    );
    expect(fake.paths).toHaveLength(4);
  } finally {
    await fake.server.stop(true);
  }
});

test("any other 503 keeps the API retry policy: the call fails after its attempts, with no migration wait", async () => {
  const fake = fakeApi([
    { status: 503, body: JSON.stringify({ kind: "tenant_unavailable" }) },
    { status: 503, body: "<html>proxy</html>", retryAfter: "1" },
  ]);
  try {
    const { api, waits } = client(fake.origin, 600_000);
    const failed = await api.commit(BODY, new AbortController().signal).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failed).toBeInstanceOf(AppError);
    expect((failed as AppError).code).toBe("api_unavailable");
    expect(fake.paths).toHaveLength(API_RETRY_ATTEMPTS);
    expect(waits).toEqual([]);
  } finally {
    await fake.server.stop(true);
  }
});

test("a lease lost while a commit waits ends the wait at once, with no further commit", async () => {
  const fake = fakeApi([{ status: 503, body: MIGRATING, retryAfter: "60" }]);
  const lease = new AbortController();
  try {
    // The production timer; the heartbeat finds the lease lost as the worker starts to wait.
    const api = createApiClient({
      baseUrl: fake.origin,
      jobId: "job-1",
      capability: "capability",
      policy: {
        timeoutMs: 5000,
        retryAttempts: API_RETRY_ATTEMPTS,
        retryBaseMs: 1,
        retryMaxMs: 1,
        migrationWaitMs: 600_000,
        migrationRetryMs: COMMIT_MIGRATION_RETRY_MS,
      },
      logger: createLogger({
        service: "test",
        strict: true,
        sink: (line) => {
          // Once the wait's timer is running.
          if (line.includes("worker.commit_migration_wait"))
            setTimeout(() => lease.abort(new AppError("lease_lost", {})), 0);
        },
      }),
    });
    const started = performance.now();
    const ended = await api.commit(BODY, lease.signal).then(
      () => null,
      (error: unknown) => error,
    );
    expect(ended).toBeInstanceOf(AppError);
    expect((ended as AppError).code).toBe("lease_lost");
    expect(fake.paths).toHaveLength(1);
    // Well inside the 60 s Retry-After.
    expect(performance.now() - started).toBeLessThan(5000);
  } finally {
    await fake.server.stop(true);
  }
});

test("a commit step whose tenant did not migrate within the wait fails the job retryable, the window left uncommitted", async () => {
  const fake = fakeApi([{ status: 503, body: MIGRATING, retryAfter: "1" }]);
  try {
    const { api, waits } = client(fake.origin, 2000);
    const state: WindowState = {
      job: {
        kind: "claimed",
        job: { id: "job-1", kind: "window", tenantId: "tenant-1", attempt: 1 },
        leaseGeneration: 1,
        leaseMs: 1000,
        deviceConnectTimeoutMs: 1000,
        window: WINDOW,
        fenceGeneration: 1,
      },
      context: undefined as never,
      ref: WINDOW,
      usage: [],
      window: {
        begin: {
          kind: "window_begin",
          ...WINDOW,
          selfSenderIds: [],
          participants: [],
          contextScope: CONTEXT_SCOPE,
        },
        events: [],
        bytes: 0,
      },
      results: fakeExtraction(WINDOW, windowSources(WINDOW), "wait"),
      committed: false,
    };
    expect(
      await commitStep(api).run(state, new AbortController().signal),
    ).toEqual({ kind: "failed", code: "worker_error", retryable: true });
    expect(state.committed).toBe(false);
    expect(waits).toEqual([1000, 1000]);
    expect(fake.paths).toHaveLength(3);
  } finally {
    await fake.server.stop(true);
  }
});
