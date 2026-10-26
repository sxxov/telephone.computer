import { createEmbedBackfillHandler } from "@server/api/jobs/embed-backfill";
import { LLM_SPEND_LIMIT_RETRY_MS } from "@server/api/limits";
import { createLlmGateway } from "@server/common/llm/gateway";
import type { LlmTransport } from "@server/common/llm/openai";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { expect, test } from "bun:test";
import { embeddingsTransport } from "../../support/embedder-fake";
import { makeJobFixture } from "../../support/job-fixture";
import { seedMemories, syntheticMemories } from "../../support/memory-seed";
import {
  LATEST_TENANT_SCHEMA,
  makeTenantDb,
} from "../../support/tenant-db-fixture";

// The API's own paid job meets OpenAI's spend limit (C141, C143): `embed_backfill` asks OpenAI on every run, and a
// run that is refused puts the job back to run after `LLM_SPEND_LIMIT_RETRY_MS` with its attempt returned. Nothing
// holds it but its own row, so it runs again by itself once OpenAI accepts calls.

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

/** The embed_backfill handler over the gateway on a fake OpenAI, a tenant with `count` unindexed memories, and the job. */
async function backfillWorld(count: number) {
  const fixture = await makeJobFixture();
  const tenant = await makeTenantDb(tenantMigrations(8)).catch(
    async (error: unknown) => {
      await fixture.cleanup();
      throw error;
    },
  );
  const cleanup = async () => {
    await tenant.cleanup();
    await fixture.cleanup();
  };
  try {
    const { openAi, transport } = fakeOpenAi();
    const embedder = createLlmGateway(
      "synthetic-openai-key",
      transport,
      fixture.clock,
      fixture.logger,
      { embeddingDims: 8 },
    );
    await tenant.write((_db, client) =>
      seedMemories(client, syntheticMemories("a", count)),
    );
    const handler = createEmbedBackfillHandler(
      {
        pool: tenant.pool,
        embedder,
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
    /** What the runner does: claim the due job, run the handler, and put a `requeue` back. */
    const run = async () => {
      const job = await fixture.jobs.claim(
        { kinds: ["embed_backfill"], owner: "replica-1", leaseMs: 60_000 },
        signal,
      );
      if (job === null) return null;
      const result = await handler(job, signal);
      if (result.kind === "requeue")
        await fixture.jobs.release(
          {
            jobId: job.id,
            owner: "replica-1",
            leaseGeneration: job.lease_generation,
            retryAfterMs: result.retryAfterMs,
          },
          signal,
        );
      return result;
    };
    const row = () =>
      fixture.control.db
        .selectFrom("jobs")
        .select(["state", "attempt", "run_after"])
        .executeTakeFirstOrThrow();
    return { fixture, tenant, openAi, run, row, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

test("a refused embed_backfill run keeps no usage and no vector, and waits the retry delay with its attempt returned", async () => {
  const world = await backfillWorld(5);
  try {
    world.openAi.limited = true;
    const refusedAt = world.fixture.clock.now();
    expect(await world.run()).toEqual({
      kind: "requeue",
      retryAfterMs: LLM_SPEND_LIMIT_RETRY_MS,
    });
    expect(world.openAi.sent).toBe(1);
    // The call did not run, so the ledger holds nothing for it, and no vector was written.
    expect(
      await world.fixture.control.db
        .selectFrom("usage_ledger")
        .selectAll()
        .execute(),
    ).toEqual([]);
    expect(
      await world.tenant.read((db) =>
        db.selectFrom("memory_vectors").select("memory_id").execute(),
      ),
    ).toEqual([]);
    // Put back with its attempt returned, so a limit that stands for a month never fails it.
    expect(await world.row()).toEqual({
      state: "queued",
      attempt: 0,
      run_after: refusedAt + LLM_SPEND_LIMIT_RETRY_MS,
    });
    // Nothing claims it before the delay is over.
    world.fixture.clock.advance(LLM_SPEND_LIMIT_RETRY_MS - 1);
    expect(await world.run()).toBeNull();
  } finally {
    await world.cleanup();
  }
});

test("a standing limit fails nothing, and once OpenAI accepts calls the job completes on its next run with no step in between", async () => {
  const world = await backfillWorld(5);
  try {
    world.openAi.limited = true;
    // A day of refusals at the retry delay: OpenAI is asked on every run, and the job is neither failed nor spent.
    const cycles = Math.ceil((24 * 60 * 60 * 1000) / LLM_SPEND_LIMIT_RETRY_MS);
    for (let cycle = 0; cycle < cycles; cycle++) {
      expect(await world.run()).toEqual({
        kind: "requeue",
        retryAfterMs: LLM_SPEND_LIMIT_RETRY_MS,
      });
      expect(await world.row()).toMatchObject({ state: "queued", attempt: 0 });
      world.fixture.clock.advance(LLM_SPEND_LIMIT_RETRY_MS);
    }
    expect(world.openAi.sent).toBe(cycles);
    expect(
      await world.fixture.control.db
        .selectFrom("usage_ledger")
        .selectAll()
        .execute(),
    ).toEqual([]);

    // The owner raises the limit: the very next run embeds the page.
    world.openAi.limited = false;
    expect(await world.run()).toMatchObject({
      kind: "complete",
      resultSummary: { tenantId: "tenant-1", processedCount: 5 },
    });
    expect(world.openAi.sent).toBe(cycles + 1);
    expect(
      await world.tenant.read((db) =>
        db.selectFrom("memory_vectors").select("memory_id").execute(),
      ),
    ).toHaveLength(5);
  } finally {
    await world.cleanup();
  }
}, 60_000);
