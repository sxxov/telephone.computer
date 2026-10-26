import { createEmbedBackfillHandler } from "@server/api/jobs/embed-backfill";
import {
  LLM_LIMIT_PROBE_MS,
  LLM_LIMIT_PROBE_WINDOW_MS,
  LLM_LIMIT_CACHE_MS,
} from "@server/api/limits";
import { budgetedLlm } from "@server/api/llm-budget";
import { migrateControlDb } from "@server/common/control-db/migrate";
import {
  readSpendLimit,
  recordSpendLimit,
} from "@server/common/control-db/queries/llm-spend-limit";
import { createLlmGateway } from "@server/common/llm/gateway";
import type { LlmTransport } from "@server/common/llm/openai";
import { NO_USAGE } from "@server/common/llm/result";
import { createRegistry } from "@server/common/platform/metrics";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { expect, test } from "bun:test";
import { createManualClock } from "../../support/clock";
import { makeControlDb } from "../../support/control-db-fixture";
import { embeddingsTransport } from "../../support/embedder-fake";
import { makeJobFixture } from "../../support/job-fixture";
import { seedMemories, syntheticMemories } from "../../support/memory-seed";
import {
  LATEST_TENANT_SCHEMA,
  makeTenantDb,
} from "../../support/tenant-db-fixture";

// OpenAI's spend limit as the only budget (C141): the durable record of a refusal, what it holds back and for how
// long, and how the API's own embeddings and its `embed_backfill` job meet it.

const START = Date.UTC(2026, 9, 10);
const signal = new AbortController().signal;
const SPEND_LIMIT_BODY = JSON.stringify({
  error: {
    message: "You exceeded your current quota",
    type: "invalid_request_error",
    code: "project_spend_limit_exceeded",
  },
});

/** A fake OpenAI endpoint that counts the requests that reach it and refuses them while `openAi.limited`. */
function fakeOpenAi() {
  const openAi = { limited: false, sent: 0 };
  const embeddings = embeddingsTransport();
  const transport: LlmTransport = (request) => {
    openAi.sent += 1;
    return openAi.limited
      ? Promise.resolve(new Response(SPEND_LIMIT_BODY, { status: 429 }))
      : embeddings(request);
  };
  return { openAi, transport };
}

async function makeBudget() {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    const clock = createManualClock(START);
    const registry = createRegistry();
    const { openAi, transport } = fakeOpenAi();
    // The API's embedder: the gateway on a fake transport.
    const gateway = createLlmGateway(
      "synthetic-openai-key",
      transport,
      clock,
      fixture.logger,
      { embeddingDims: 8 },
    );
    const llm = budgetedLlm(
      fixture.control,
      clock,
      fixture.logger,
      registry,
      gateway,
    );
    return { ...fixture, clock, registry, gateway, openAi, ...llm };
  } catch (error) {
    await fixture.cleanup();
    throw error;
  }
}

const options = { tenantId: "tenant-1", idempotencyKey: "k-1", signal };

test("with no refusal on record the budget admits everything and rereads the record at most once a cache interval", async () => {
  const world = await makeBudget();
  try {
    expect(await world.budget.admit()).toEqual({ kind: "open" });
    expect(await world.budget.phase()).toEqual({ kind: "open" });

    // Another replica records a refusal; this one still remembers its reading.
    await world.control.run(recordSpendLimit(world.control, world.clock.now()));
    world.clock.advance(LLM_LIMIT_CACHE_MS - 1);
    expect(await world.budget.admit()).toEqual({ kind: "open" });
    world.clock.advance(1);
    expect(await world.budget.admit()).toMatchObject({ kind: "reached" });
    // Requests that arrive together share one read.
    const together = await Promise.all(
      Array.from({ length: 20 }, () => world.budget.admit()),
    );
    expect(new Set(together.map((check) => check.kind))).toEqual(
      new Set(["reached"]),
    );
  } finally {
    await world.cleanup();
  }
});

test("a refusal holds new work for the probe interval, then work flows again, one job at a time before it is trusted", async () => {
  const world = await makeBudget();
  try {
    const refusedAt = world.clock.now();
    await world.budget.refused(signal);
    const until = refusedAt + LLM_LIMIT_PROBE_MS;
    expect(await world.budget.admit()).toEqual({
      kind: "reached",
      resetsAt: until,
      retryAfterSeconds: LLM_LIMIT_PROBE_MS / 1000,
    });
    expect(await world.budget.phase()).toEqual({ kind: "held", until });

    // The wait a refused request is told shrinks with the hold, and is never zero.
    world.clock.advance(LLM_LIMIT_PROBE_MS - 400);
    expect(await world.budget.admit()).toEqual({
      kind: "reached",
      resetsAt: until,
      retryAfterSeconds: 1,
    });

    // The hold ends: new work is accepted, and the machine manager probes with one job at a time.
    world.clock.advance(400);
    expect(await world.budget.admit()).toEqual({ kind: "open" });
    expect(await world.budget.phase()).toEqual({ kind: "probing" });
    world.clock.advance(LLM_LIMIT_PROBE_WINDOW_MS - 1);
    expect(await world.budget.phase()).toEqual({ kind: "probing" });
    world.clock.advance(1);
    expect(await world.budget.phase()).toEqual({ kind: "open" });

    // The next refusal holds it again from its own time.
    const second = world.clock.now();
    await world.budget.refused(signal);
    expect(await world.budget.admit()).toMatchObject({
      kind: "reached",
      resetsAt: second + LLM_LIMIT_PROBE_MS,
    });
    expect(world.registry.render()).toContain("llm_spend_limited_total 2\n");
  } finally {
    await world.cleanup();
  }
});

test("the record is the authority: a second replica and a restarted one agree, and it only moves forward", async () => {
  const world = await makeBudget();
  try {
    await world.budget.refused(signal);
    const refusedAt = world.clock.now();

    // A replica that starts later reads the same record.
    const other = budgetedLlm(
      world.control,
      world.clock,
      world.logger,
      createRegistry(),
      world.gateway,
    );
    expect(await other.budget.admit()).toMatchObject({
      kind: "reached",
      resetsAt: refusedAt + LLM_LIMIT_PROBE_MS,
    });

    // Reports arrive out of order from machines that met the refusal together: the latest stands.
    await world.control.run(recordSpendLimit(world.control, refusedAt - 5_000));
    await world.control.run(recordSpendLimit(world.control, refusedAt + 7_000));
    await world.control.run(recordSpendLimit(world.control, refusedAt + 2_000));
    expect(await readSpendLimit(world.control)).toBe(refusedAt + 7_000);
  } finally {
    await world.cleanup();
  }
});

test("the API's embedder passes calls while open, records OpenAI's refusal, then refuses unsent until the hold ends", async () => {
  const world = await makeBudget();
  try {
    expect(world.embedder.embedding).toEqual(world.gateway.embedding);
    expect((await world.embedder.embed(["a memory"], options)).kind).toBe("ok");
    expect(world.openAi.sent).toBe(1);

    // OpenAI refuses: the result says so, and the refusal is on record for every replica.
    world.openAi.limited = true;
    expect(await world.embedder.embed(["a memory"], options)).toEqual({
      kind: "spend_limited",
      retryable: true,
      usage: NO_USAGE,
    });
    expect(world.openAi.sent).toBe(2);
    expect(await readSpendLimit(world.control)).toBe(world.clock.now());

    // Held: refused before any request, at no cost, and the telemetry carries no text.
    expect(
      await world.embedder.embed(["a memory"], {
        ...options,
        idempotencyKey: "k-2",
      }),
    ).toEqual({ kind: "spend_limited", retryable: true, usage: NO_USAGE });
    expect(world.openAi.sent).toBe(2);
    const held = world.lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter(
        (line) => line.event === "llm.call" && line.code === "limit_held",
      );
    expect(held).toEqual([
      expect.objectContaining({
        level: "warn",
        task: "embed",
        kind: "spend_limited",
        count: 0,
        costMicros: 0,
      }),
    ]);

    // After the hold OpenAI is tried again; still refusing, it holds the limit again.
    world.clock.advance(LLM_LIMIT_PROBE_MS);
    expect(
      (
        await world.embedder.embed(["a memory"], {
          ...options,
          idempotencyKey: "k-3",
        })
      ).kind,
    ).toBe("spend_limited");
    expect(world.openAi.sent).toBe(3);
    expect(await world.budget.admit()).toMatchObject({ kind: "reached" });

    // The limit is raised: the next probe goes through, and work flows.
    world.openAi.limited = false;
    world.clock.advance(LLM_LIMIT_PROBE_MS);
    expect(
      (
        await world.embedder.embed(["a memory"], {
          ...options,
          idempotencyKey: "k-4",
        })
      ).kind,
    ).toBe("ok");
    expect(world.registry.render()).toContain("llm_spend_limited_total 2\n");
  } finally {
    await world.cleanup();
  }
});

/** The embed_backfill handler over the world's embedder, a tenant with `count` unindexed memories, and a leased job. */
async function backfillWorld(count: number) {
  const world = await makeBudget();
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
  const cleanup = async () => {
    await tenant.cleanup();
    await fixture.cleanup();
    await world.cleanup();
  };
  try {
    await tenant.write((_db, client) =>
      seedMemories(client, syntheticMemories("a", count)),
    );
    const handler = createEmbedBackfillHandler(
      {
        pool: tenant.pool,
        embedder: world.embedder,
        budget: world.budget,
        clock: world.clock,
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
    // Puts the claimed job back as the runner does for a requeue, and reads what is left of it.
    const requeue = async (retryAfterMs: number) => {
      await fixture.jobs.release(
        {
          jobId: job.id,
          owner: "replica-1",
          leaseGeneration: job.lease_generation,
          retryAfterMs,
        },
        signal,
      );
      return fixture.control.db
        .selectFrom("jobs")
        .select(["state", "attempt"])
        .executeTakeFirstOrThrow();
    };
    return { world, fixture, tenant, handler, job, requeue, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

test("an embed_backfill job waits out a hold without a model call or a spent attempt", async () => {
  const held = await backfillWorld(5);
  try {
    await held.world.budget.refused(signal);
    const result = await held.handler(held.job, signal);
    expect(result).toEqual({
      kind: "requeue",
      retryAfterMs: LLM_LIMIT_PROBE_MS,
    });
    expect(held.world.openAi.sent).toBe(0);
    // Put back with its attempt returned, so a month of waiting never fails it.
    expect(await held.requeue(LLM_LIMIT_PROBE_MS)).toEqual({
      state: "queued",
      attempt: 0,
    });
  } finally {
    await held.cleanup();
  }
});

test("an embed_backfill job whose own call OpenAI refuses records it, keeps no usage and waits the probe interval", async () => {
  const held = await backfillWorld(5);
  try {
    held.world.openAi.limited = true;
    expect(await held.handler(held.job, signal)).toEqual({
      kind: "requeue",
      retryAfterMs: LLM_LIMIT_PROBE_MS,
    });
    expect(held.world.openAi.sent).toBe(1);
    expect(await readSpendLimit(held.world.control)).toBe(
      held.world.clock.now(),
    );
    // The call did not run, so the ledger holds nothing for it, and no vector was written.
    expect(
      await held.fixture.control.db
        .selectFrom("usage_ledger")
        .selectAll()
        .execute(),
    ).toEqual([]);
    expect(
      await held.tenant.read((db) =>
        db.selectFrom("memory_vectors").select("memory_id").execute(),
      ),
    ).toEqual([]);
    expect(await held.requeue(LLM_LIMIT_PROBE_MS)).toEqual({
      state: "queued",
      attempt: 0,
    });

    // Nothing claims it during the hold. Then OpenAI accepts calls again, and the next claim embeds the page.
    const claim = () =>
      held.fixture.jobs.claim(
        { kinds: ["embed_backfill"], owner: "replica-1", leaseMs: 60_000 },
        signal,
      );
    held.fixture.clock.advance(LLM_LIMIT_PROBE_MS - 1);
    expect(await claim()).toBeNull();
    held.fixture.clock.advance(1);
    held.world.openAi.limited = false;
    held.world.clock.advance(LLM_LIMIT_PROBE_MS);
    const again = await claim();
    if (again === null) throw new Error("The job was not claimable");
    expect(again.attempt).toBe(1);
    expect(await held.handler(again, signal)).toMatchObject({
      kind: "complete",
      resultSummary: { tenantId: "tenant-1", processedCount: 5 },
    });
    expect(held.world.openAi.sent).toBe(2);
  } finally {
    await held.cleanup();
  }
});
