import { createEmbedBackfillHandler } from "@server/api/jobs/embed-backfill";
import { LLM_BUDGET_CACHE_MS, LLM_BUDGET_REQUEUE_MS } from "@server/api/limits";
import { budgetedLlm } from "@server/api/llm-budget";
import type { ControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createLlmGateway } from "@server/common/llm/gateway";
import { NO_USAGE } from "@server/common/llm/result";
import { createRegistry } from "@server/common/platform/metrics";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { expect, test } from "bun:test";
import { createManualClock } from "../../support/clock";
import { makeControlDb } from "../../support/control-db-fixture";
import { embeddingsTransport } from "../../support/embedder-fake";
import { makeJobFixture } from "../../support/job-fixture";
import {
  LATEST_TENANT_SCHEMA,
  makeTenantDb,
} from "../../support/tenant-db-fixture";

// The optional monthly LLM budget (C133): what it counts, when it reads, and what it answers.

const CACHE_MS = LLM_BUDGET_CACHE_MS;
const CAP_MICROS = 1_000_000;
const OCTOBER = Date.UTC(2026, 9, 1);
const NOVEMBER = Date.UTC(2026, 10, 1);
const signal = new AbortController().signal;

async function makeBudget(capUsd: number | undefined) {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    const clock = createManualClock(OCTOBER + 10 * 24 * 60 * 60_000);
    const registry = createRegistry();
    const sent = { count: 0 };
    // The API's embedder: the gateway on a fake transport that counts the requests that reach it.
    const gateway = createLlmGateway(
      "synthetic-openai-key",
      embeddingsTransport(() => {
        sent.count += 1;
      }),
      clock,
      fixture.logger,
      { embeddingDims: 8 },
    );
    const llm = budgetedLlm(
      fixture.control,
      clock,
      fixture.logger,
      registry,
      capUsd === undefined ? {} : { LLM_BUDGET_USD: capUsd },
      gateway,
    );
    return { ...fixture, clock, registry, gateway, sent, ...llm };
  } catch (error) {
    await fixture.cleanup();
    throw error;
  }
}

let rows = 0;
/** One ledger row first written at `createdAt`; unknown usage keeps its reserved cost. */
function spend(
  control: ControlDb,
  createdAt: number,
  usage: r<{ costMicros: number } | { reservedMicros: number }>,
) {
  rows += 1;
  const known = "costMicros" in usage;
  return control.withWriteRetry(
    () =>
      control.run(
        control.db.insertInto("usage_ledger").values({
          job_id: `job-${rows}`,
          group_id: null,
          tenant_id: null,
          task: "extract_window",
          model: "gpt-6-luna",
          input_tokens: null,
          output_tokens: null,
          reasoning_tokens: null,
          cached_tokens: null,
          cost_micros: known ? usage.costMicros : null,
          usage_known: known ? 1 : 0,
          reserved_cost_micros: known ? 0 : usage.reservedMicros,
          attempt: 1,
          created_at: createdAt,
        }),
      ),
    signal,
  );
}

function logged(lines: readonly string[]) {
  return lines
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line.event === "llm.budget_reached");
}

test("with no cap the budget admits everything and never reads the ledger", async () => {
  const world = await makeBudget(undefined);
  await spend(world.control, world.clock.now(), {
    costMicros: 10 * CAP_MICROS,
  });
  // A read would fail on a closed database.
  await world.cleanup();
  expect(await world.budget.admit()).toEqual({ kind: "open" });
  expect(world.registry.render()).toBe("");
});

test("counts the calendar month in UTC, with an unknown usage at its reserved cost", async () => {
  const world = await makeBudget(1);
  try {
    // Outside October: the last millisecond of September and the first of November.
    await spend(world.control, OCTOBER - 1, { costMicros: 5 * CAP_MICROS });
    await spend(world.control, NOVEMBER, { costMicros: 5 * CAP_MICROS });
    // Inside it: the first and the last millisecond, and a call that may have been billed.
    await spend(world.control, OCTOBER, { costMicros: 400_000 });
    await spend(world.control, NOVEMBER - 1, { costMicros: 250_000 });
    await spend(world.control, world.clock.now(), { reservedMicros: 349_999 });
    expect(await world.budget.admit()).toEqual({ kind: "open" });

    // One more micro-dollar is the cap: at it, not under it, is reached.
    await spend(world.control, world.clock.now(), { costMicros: 1 });
    world.clock.advance(CACHE_MS);
    expect(await world.budget.admit()).toEqual({
      kind: "reached",
      resetsAt: NOVEMBER,
    });
  } finally {
    await world.cleanup();
  }
});

test("reads the ledger at most once a cache interval, holds the cap for the month and counts the next month afresh", async () => {
  const world = await makeBudget(1);
  try {
    await spend(world.control, world.clock.now(), { costMicros: 500_000 });
    expect(await world.budget.admit()).toEqual({ kind: "open" });

    // The cap is crossed, but the replica's reading is still fresh.
    await spend(world.control, world.clock.now(), { costMicros: 600_000 });
    world.clock.advance(CACHE_MS - 1);
    expect(await world.budget.admit()).toEqual({ kind: "open" });
    world.clock.advance(1);
    const reached = { kind: "reached" as const, resetsAt: NOVEMBER };
    expect(await world.budget.admit()).toEqual(reached);

    // The ledger only grows, so a reading at the cap stands for the rest of the month without another read.
    await world.control.run(world.control.db.deleteFrom("usage_ledger"));
    world.clock.advance(20 * 24 * 60 * 60_000);
    expect(await world.budget.admit()).toEqual(reached);

    // The cap is logged and counted once, with the cost it was reached at and nothing about the work.
    expect(logged(world.lines)).toEqual([
      {
        level: "warn",
        service: "api",
        event: "llm.budget_reached",
        state: "reached",
        costMicros: 1_100_000,
      },
    ]);
    expect(world.registry.render()).toContain("llm_budget_reached_total 1\n");

    // November has no spend yet; reaching the cap again there is a new event.
    world.clock.set(NOVEMBER);
    expect(await world.budget.admit()).toEqual({ kind: "open" });
    await spend(world.control, NOVEMBER, { costMicros: CAP_MICROS });
    world.clock.advance(CACHE_MS);
    expect(await world.budget.admit()).toMatchObject({ kind: "reached" });
    expect(logged(world.lines)).toHaveLength(2);
    expect(world.registry.render()).toContain("llm_budget_reached_total 2\n");
  } finally {
    await world.cleanup();
  }
});

test("the API's embedder passes calls through while the budget is open and refuses them, unsent, at the cap", async () => {
  const world = await makeBudget(1);
  try {
    const options = { tenantId: "tenant-1", idempotencyKey: "k-1", signal };
    expect(world.embedder.embedding).toEqual(world.gateway.embedding);
    expect((await world.embedder.embed(["a memory"], options)).kind).toBe("ok");
    expect(world.sent.count).toBe(1);

    await spend(world.control, world.clock.now(), { costMicros: CAP_MICROS });
    world.clock.advance(CACHE_MS);
    // A refusal before any request: retryable, no tokens and no cost, and its telemetry carries no text.
    expect(
      await world.embedder.embed(["a memory"], {
        ...options,
        idempotencyKey: "k-2",
      }),
    ).toEqual({ kind: "rate_limited", retryable: true, usage: NO_USAGE });
    expect(world.sent.count).toBe(1);
    const refusals = world.lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter(
        (line) => line.event === "llm.call" && line.code === "budget_reached",
      );
    expect(refusals).toEqual([
      expect.objectContaining({
        level: "warn",
        task: "embed",
        kind: "rate_limited",
        count: 0,
        costMicros: 0,
      }),
    ]);
  } finally {
    await world.cleanup();
  }
});

test("an embed_backfill job waits for the next month or a raised cap, without a model call or a spent attempt", async () => {
  const world = await makeBudget(1);
  const fixture = await makeJobFixture().catch(async (error: unknown) => {
    await world.cleanup();
    throw error;
  });
  const tenant = await makeTenantDb(tenantMigrations(8)).catch(
    async (error: unknown) => {
      await fixture.cleanup();
      await world.cleanup();
      throw error;
    },
  );
  try {
    await spend(world.control, world.clock.now(), { costMicros: CAP_MICROS });
    const handler = createEmbedBackfillHandler(
      {
        pool: tenant.pool,
        embedder: world.embedder,
        budget: world.budget,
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
        payload: { tenantId: "tenant-1", model: "text-embedding-3-small" },
      },
      signal,
    );
    const job = await fixture.jobs.claim(
      { kinds: ["embed_backfill"], owner: "replica-1", leaseMs: 60_000 },
      signal,
    );
    if (job === null) throw new Error("No job was queued");
    expect(await handler(job, signal)).toEqual({
      kind: "requeue",
      retryAfterMs: LLM_BUDGET_REQUEUE_MS,
    });
    expect(world.sent.count).toBe(0);
    // Put back with its attempt returned, so a month of waiting never fails it.
    await fixture.jobs.release(
      {
        jobId: job.id,
        owner: "replica-1",
        leaseGeneration: job.lease_generation,
        retryAfterMs: LLM_BUDGET_REQUEUE_MS,
      },
      signal,
    );
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "attempt"])
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "queued", attempt: 0 });
  } finally {
    await tenant.cleanup();
    await fixture.cleanup();
    await world.cleanup();
  }
});
