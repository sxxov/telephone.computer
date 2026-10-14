import { createEmbedBackfillHandler } from "@server/api/jobs/embed-backfill";
import type { ControlHandler } from "@server/api/schedulers/control-jobs";
import type { ControlDb } from "@server/common/control-db/client";
import type { ControlKind } from "@server/common/jobs/kinds";
import { createLlmGateway } from "@server/common/llm/gateway";
import type { LlmTransport } from "@server/common/llm/openai";
import { EMBED_TASK } from "@server/common/llm/tasks";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import { expect, test } from "bun:test";
import { embeddingsTransport } from "../../support/embedder-fake";
import { makeJobFixture } from "../../support/job-fixture";
import {
  cleanupJobRunner,
  makeJobLogEvents,
  makeJobRunner,
  nextJobEvent,
} from "../../support/job-runner";
import { seedMemories, syntheticMemories } from "../../support/memory-seed";
import {
  LATEST_TENANT_SCHEMA,
  makeTenantDb,
} from "../../support/tenant-db-fixture";

const DIMS = 8;
const MODEL = EMBED_TASK.model;
/** One page: each claim makes one embed call for all of them. */
const MEMORIES = 40;
/** The fake transport bills 8 tokens per text. */
const PAGE_TOKENS = MEMORIES * 8;

/** What a test does to the tenant DB around the runner: inject and lift a fault. */
type Tenant = r<Pick<Awaited<ReturnType<typeof makeTenantDb>>, "write">>;

/**
 * One tenant with a page of memories, its `embed_backfill` job, and the
 * control runner that runs the real handler with `transport` behind the
 * gateway; `prepare` runs on the tenant before the runner starts. `step`
 * lets a retry's backoff pass and waits for the job's next settlement.
 */
async function makeBackfill(
  transport: LlmTransport,
  prepare: (tenant: Tenant) => Promise<void> = () => Promise.resolve(),
) {
  const logs = makeJobLogEvents();
  // Every retry waits half its backoff cap, so none is due before `step` lets time pass.
  const fixture = await makeJobFixture({
    onLog: logs.onLog,
    random: () => 0.5,
  });
  const tenant = await makeTenantDb(tenantMigrations(DIMS)).catch(
    async (error: unknown) => {
      await fixture.cleanup();
      throw error;
    },
  );
  const cleanup = async () => {
    try {
      await tenant.cleanup();
    } finally {
      await fixture.cleanup();
    }
  };
  try {
    await tenant.write((_db, client) =>
      seedMemories(client, syntheticMemories("m", MEMORIES)),
    );
    await prepare(tenant);
  } catch (error) {
    await cleanup();
    throw error;
  }
  const handler = createEmbedBackfillHandler(
    {
      pool: tenant.pool,
      embedder: createLlmGateway(
        "synthetic-openai-key",
        transport,
        fixture.clock,
        tenant.logger,
        { embeddingDims: DIMS, retry: { attempts: 1 } },
      ),
      clock: fixture.clock,
      logger: tenant.logger,
      pageSize: 100,
      schemaWait: {
        jobs: {
          enqueue: () => Promise.reject(new Error("No migration expected")),
        },
        targetVersion: LATEST_TENANT_SCHEMA,
        retryAfterMs: 5_000,
      },
    },
    fixture.control,
  );
  await fixture.jobs.enqueue(
    {
      kind: "embed_backfill",
      idempotencyKey: "backfill",
      priority: 1,
      payload: { tenantId: "tenant-1", model: MODEL },
    },
    fixture.signal,
  );
  const first = nextJobEvent(logs.events, "job.fail");
  const { runner, ticks } = makeJobRunner(
    fixture.jobs,
    fixture.clock,
    fixture.logger,
    new Map<ControlKind, ControlHandler>([["embed_backfill", handler]]),
  );
  return {
    tenant,
    control: fixture.control,
    first,
    /** Lets the retry's backoff (at most `retryMaxMs`) pass and waits for `event`. */
    async step(event: "job.fail" | "job.complete") {
      const settled = nextJobEvent(logs.events, event);
      fixture.clock.advance(100);
      ticks.dispatchEvent(new Event("tick"));
      await settled;
    },
    cleanup: () => cleanupJobRunner(runner, cleanup),
  };
}

function ledger(control: ControlDb) {
  return control.db
    .selectFrom("usage_ledger")
    .select([
      "attempt",
      "task",
      "group_id",
      "tenant_id",
      "input_tokens",
      "usage_known",
      "reserved_cost_micros",
    ])
    .orderBy("attempt")
    .execute();
}

function job(control: ControlDb) {
  return control.db
    .selectFrom("jobs")
    .select(["state", "attempt", "error_code"])
    .executeTakeFirstOrThrow();
}

function row(attempt: number, inputTokens: number, reserved = 0) {
  return {
    attempt,
    task: "embed",
    group_id: null,
    tenant_id: "tenant-1",
    input_tokens: inputTokens,
    usage_known: reserved === 0 ? (1 as const) : (0 as const),
    reserved_cost_micros: reserved,
  };
}

test("embed calls that failed after they were funded keep their usage, one row per lease generation, beside the retry's", async () => {
  const answer = embeddingsTransport();
  let calls = 0;
  const backfill = await makeBackfill(async (request: Request) => {
    calls += 1;
    // Billed, but its vectors are missing: known usage, a retryable invalid output.
    if (calls === 1)
      return Response.json({
        object: "list",
        model: MODEL,
        data: [],
        usage: { prompt_tokens: PAGE_TOKENS, total_tokens: PAGE_TOKENS },
      });
    // Dropped after it was sent: the provider may have billed it, so its usage is unknown.
    if (calls === 2) throw new TypeError("connection dropped");
    return answer(request);
  });
  try {
    await backfill.first;
    expect(await ledger(backfill.control)).toEqual([row(1, PAGE_TOKENS)]);
    expect(await job(backfill.control)).toEqual({
      state: "queued",
      attempt: 1,
      error_code: "handler_failed",
    });

    await backfill.step("job.fail");
    const [, unknown] = await ledger(backfill.control);
    expect(unknown!.reserved_cost_micros).toBeGreaterThan(0);
    expect(await ledger(backfill.control)).toEqual([
      row(1, PAGE_TOKENS),
      row(2, 0, unknown!.reserved_cost_micros),
    ]);

    // The retry embeds and writes the page; the failed generations' rows stay as they were.
    await backfill.step("job.complete");
    expect(calls).toBe(3);
    expect(await job(backfill.control)).toMatchObject({
      state: "succeeded",
      attempt: 3,
    });
    expect(await ledger(backfill.control)).toEqual([
      row(1, PAGE_TOKENS),
      row(2, 0, unknown!.reserved_cost_micros),
      row(3, PAGE_TOKENS),
    ]);
  } finally {
    await backfill.cleanup();
  }
});

test("a tenant write that fails after a successful embed keeps the embed's usage, and the retry adds its own row", async () => {
  let calls = 0;
  const fault = async (tenant: Tenant, sql: string) => {
    await tenant.write((_db, client) =>
      runTenantBatch(client, [{ sql, args: [] }]),
    );
  };
  // Injected before the runner starts: every vector insert aborts the tenant batch.
  const backfill = await makeBackfill(
    embeddingsTransport(() => {
      calls += 1;
    }),
    (tenant) =>
      fault(
        tenant,
        `CREATE TRIGGER fail_vectors BEFORE INSERT ON memory_vectors
          BEGIN SELECT RAISE(ABORT, 'injected tenant write failure'); END`,
      ),
  );
  try {
    await backfill.first;
    expect(calls).toBe(1);
    expect(await ledger(backfill.control)).toEqual([row(1, PAGE_TOKENS)]);
    expect(await job(backfill.control)).toEqual({
      state: "queued",
      attempt: 1,
      error_code: "handler_failed",
    });
    expect(
      await backfill.tenant.read((db) =>
        db
          .selectFrom("memory_vectors")
          .select((eb) => eb.fn.countAll<number>().as("count"))
          .executeTakeFirstOrThrow(),
      ),
    ).toEqual({ count: 0 });

    await fault(backfill.tenant, "DROP TRIGGER fail_vectors");
    await backfill.step("job.complete");
    expect(calls).toBe(2);
    expect(await job(backfill.control)).toMatchObject({
      state: "succeeded",
      attempt: 2,
    });
    expect(await ledger(backfill.control)).toEqual([
      row(1, PAGE_TOKENS),
      row(2, PAGE_TOKENS),
    ]);
  } finally {
    await backfill.cleanup();
  }
});
