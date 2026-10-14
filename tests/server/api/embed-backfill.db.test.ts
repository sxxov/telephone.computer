import { createEmbedBackfillHandler } from "@server/api/jobs/embed-backfill";
import {
  RetryableFailure,
  type ControlHandler,
} from "@server/api/schedulers/control-jobs";
import type { ControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import type { Job } from "@server/common/control-db/queries/jobs";
import { createLlmGateway, type Embedder } from "@server/common/llm/gateway";
import { EMBED_TASK } from "@server/common/llm/tasks";
import { vectorBytes } from "@server/common/memory/vectors";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { indexMemoryVectors } from "@server/common/tenant-db/queries/memory-index";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import { expect, test } from "bun:test";
import { createManualClock } from "../../support/clock";
import { makeControlDb } from "../../support/control-db-fixture";
import { fakeEmbedder, syntheticVector } from "../../support/embedder-fake";
import { seedMemories, syntheticMemories } from "../../support/memory-seed";
import {
  LATEST_TENANT_SCHEMA,
  makeTenantDb,
} from "../../support/tenant-db-fixture";

const DIMS = 8;
const MODEL = EMBED_TASK.model;
type Tenant = r<
  Pick<
    Awaited<ReturnType<typeof makeTenantDb>>,
    "pool" | "logger" | "read" | "write"
  >
>;
type Result = Awaited<ReturnType<ControlHandler>>;

function jobOf(
  progress: object = {},
  model: string = MODEL,
  leaseGeneration = 1,
): Job {
  return {
    id: "job-1",
    kind: "embed_backfill",
    tenant_id: "tenant-1",
    chat_key: null,
    group_id: null,
    idempotency_key: `embed_backfill:tenant-1:${model}`,
    state: "leased",
    priority: 1,
    attempt: 1,
    max_attempts: 8,
    lease_owner: "replica-1",
    lease_expires_at: 60_000,
    lease_generation: leaseGeneration,
    run_after: 0,
    progress: JSON.stringify(progress),
    payload: JSON.stringify({ tenantId: "tenant-1", model }),
    result_summary: "{}",
    error_code: null,
    created_at: 0,
    updated_at: 0,
  };
}

/** A migrated tenant DB and the control DB that holds the usage ledger. */
async function makeBackfill() {
  const tenant = await makeTenantDb(tenantMigrations(DIMS));
  const control = await makeControlDb();
  await migrateControlDb(control.control.db);
  return {
    tenant,
    control: control.control,
    cleanup: async () => {
      try {
        await tenant.cleanup();
      } finally {
        await control.cleanup();
      }
    },
  };
}

function handlerOf(
  tenant: Tenant,
  control: ControlDb,
  embedder: r<Embedder>,
): ControlHandler {
  return createEmbedBackfillHandler(
    {
      pool: tenant.pool,
      embedder,
      clock: createManualClock(0),
      logger: tenant.logger,
      pageSize: 100,
      // Every tenant here is at the current schema, so no migration is ever queued.
      schemaWait: {
        jobs: {
          enqueue: () => Promise.reject(new Error("No migration expected")),
        },
        targetVersion: LATEST_TENANT_SCHEMA,
        retryAfterMs: 5_000,
      },
    },
    control,
  );
}

/**
 * Runs the job the way the runner does: each claim has the next lease
 * generation, its effects are applied, and a yield's progress feeds the next claim.
 */
async function runToEnd(handler: ControlHandler, control: ControlDb) {
  const results: Result[] = [];
  let progress = {};
  for (let generation = 1; ; generation++) {
    const result = await handler(
      jobOf(progress, MODEL, generation),
      new AbortController().signal,
    );
    results.push(result);
    if ("effects" in result && result.effects !== undefined)
      await control.batch(result.effects);
    if (result.kind !== "yield") return results;
    progress = result.progress as object;
  }
}

/** Every memory a fake embedder was asked for, by id (the synthetic text names it). */
function embeddedIds(calls: readonly (readonly string[])[]) {
  return calls.flat().map((text) => /memory (\S+) about/.exec(text)![1]!);
}

async function vectorRows(tenant: Tenant) {
  return tenant.read((db) =>
    db
      .selectFrom("memory_vectors")
      .select(["memory_id", "model", "embedding"])
      .orderBy("memory_id")
      .execute(),
  );
}

/**
 * 250 memories without vectors, 20 indexed by a retired model, 10 already
 * indexed by the current one, and 15 superseded ones, which are never searched.
 */
async function seedTenant(tenant: Tenant) {
  const fresh = syntheticMemories("a-fresh", 250);
  const retired = syntheticMemories("b-retired", 20);
  const current = syntheticMemories("c-current", 10);
  const superseded = syntheticMemories("d-superseded", 15);
  await tenant.write(async (_db, client) => {
    await seedMemories(client, [
      ...fresh,
      ...retired,
      ...current,
      ...superseded,
    ]);
    const indexed = (rows: r<typeof retired>, model: string) =>
      rows.map((memory) => ({
        memoryId: memory.id,
        model,
        dims: DIMS,
        embedding: vectorBytes(Float32Array.from(syntheticVector("old", DIMS))),
      }));
    await runTenantBatch(client, [
      ...indexMemoryVectors(indexed(retired, "text-embedding-ada-002")),
      ...indexMemoryVectors(indexed(current, MODEL)),
      {
        sql: "DELETE FROM memory_active WHERE memory_id LIKE 'd-superseded-%'",
        args: [],
      },
    ]);
  });
  return { fresh, retired, current, superseded };
}

test("a backfill pages the active memories without a current-model vector, embeds each once and re-embeds a retired model's", async () => {
  const { tenant, control, cleanup } = await makeBackfill();
  try {
    const seeded = await seedTenant(tenant);
    const before = await vectorRows(tenant);
    const calls: string[][] = [];
    const handler = handlerOf(
      tenant,
      control,
      fakeEmbedder(DIMS, (texts) => calls.push([...texts])),
    );
    const results = await runToEnd(handler, control);
    expect(results.map((result) => result.kind)).toEqual([
      "yield",
      "yield",
      "complete",
    ]);
    expect(results.at(-1)).toMatchObject({
      kind: "complete",
      resultSummary: { tenantId: "tenant-1", processedCount: 270 },
    });
    expect(calls.map((texts) => texts.length)).toEqual([100, 100, 70]);
    const expected = [...seeded.fresh, ...seeded.retired].map((m) => m.id);
    expect(embeddedIds(calls).sort()).toEqual(expected.sort());
    const after = await vectorRows(tenant);
    expect(after).toHaveLength(280);
    expect(after.every((row) => row.model === MODEL)).toBe(true);
    // A vector the current model already wrote is kept as it was.
    const kept = (rows: r<typeof before>) =>
      rows.filter((row) => row.memory_id.startsWith("c-current"));
    expect(kept(after)).toEqual(kept(before));
    // Each claim's usage is its own ledger row; platform work has no funding group.
    expect(
      await control.db
        .selectFrom("usage_ledger")
        .select(["attempt", "task", "model", "group_id", "input_tokens"])
        .orderBy("attempt")
        .execute(),
    ).toEqual(
      [800, 800, 560].map((tokens, index) => ({
        attempt: index + 1,
        task: "embed",
        model: MODEL,
        group_id: null,
        input_tokens: tokens,
      })),
    );
    // Nothing is left: a second job reads one empty page and completes.
    expect(await runToEnd(handler, control)).toEqual([
      {
        kind: "complete",
        resultSummary: { tenantId: "tenant-1", processedCount: 0 },
        effects: [],
      },
    ]);
    expect(calls).toHaveLength(3);
  } finally {
    await cleanup();
  }
});

test("a claim that wrote its page but lost its yield repeats the read, which skips what it wrote", async () => {
  const { tenant, control, cleanup } = await makeBackfill();
  try {
    await seedTenant(tenant);
    const calls: string[][] = [];
    const handler = handlerOf(
      tenant,
      control,
      fakeEmbedder(DIMS, (texts) => calls.push([...texts])),
    );
    // The first claim's page is written; its progress never reached the job.
    expect((await handler(jobOf(), new AbortController().signal)).kind).toBe(
      "yield",
    );
    await runToEnd(handler, control);
    const ids = embeddedIds(calls);
    expect(ids).toHaveLength(270);
    expect(new Set(ids).size).toBe(270);
  } finally {
    await cleanup();
  }
});

test("a job for a retired model ends without embedding, and provider failures are retried or final by kind", async () => {
  const { tenant, control, cleanup } = await makeBackfill();
  try {
    await seedTenant(tenant);
    const signal = new AbortController().signal;
    let calls = 0;
    const counting = handlerOf(
      tenant,
      control,
      fakeEmbedder(DIMS, () => {
        calls += 1;
      }),
    );
    expect(await counting(jobOf({}, "text-embedding-ada-002"), signal)).toEqual(
      { kind: "failed", errorCode: "embedding_model_changed" },
    );
    expect(calls).toBe(0);
    const failing = (status: number) =>
      handlerOf(
        tenant,
        control,
        createLlmGateway(
          "synthetic-openai-key",
          async () => new Response("{}", { status }),
          createManualClock(0),
          tenant.logger,
          { embeddingDims: DIMS, retry: { attempts: 1 } },
        ),
      );
    // A refused request (400) is final for the job; a throttled one (429) is retried with backoff.
    // Either way the call's usage goes with the failure: the provider ran neither, so it is zero.
    const refused = await failing(400)(jobOf(), signal);
    expect(refused).toMatchObject({
      kind: "failed",
      errorCode: "embed_provider_error",
    });
    const throttled = await failing(429)(jobOf({}, MODEL, 2), signal).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(throttled).toBeInstanceOf(RetryableFailure);
    if (refused.kind !== "failed" || !(throttled instanceof RetryableFailure))
      throw new Error("Both calls must fail");
    await control.batch([...(refused.effects ?? []), ...throttled.effects]);
    expect(
      await control.db
        .selectFrom("usage_ledger")
        .select([
          "attempt",
          "task",
          "input_tokens",
          "cost_micros",
          "usage_known",
        ])
        .orderBy("attempt")
        .execute(),
    ).toEqual(
      [1, 2].map((attempt) => ({
        attempt,
        task: "embed",
        input_tokens: 0,
        cost_micros: 0,
        usage_known: 1,
      })),
    );
    expect(
      (await vectorRows(tenant)).filter((row) => row.model === MODEL),
    ).toHaveLength(10);
  } finally {
    await cleanup();
  }
});

test("memories committed before the text index existed get their full-text rows, with a model call only for missing vectors", async () => {
  const { tenant, control, cleanup } = await makeBackfill();
  try {
    const indexed = syntheticMemories("t-vector", 150);
    const bare = syntheticMemories("u-bare", 10);
    await tenant.write(async (_db, client) => {
      await seedMemories(client, [...indexed, ...bare]);
      await runTenantBatch(client, [
        ...indexMemoryVectors(
          indexed.map((memory) => ({
            memoryId: memory.id,
            model: MODEL,
            dims: DIMS,
            embedding: vectorBytes(
              Float32Array.from(syntheticVector(memory.content, DIMS)),
            ),
          })),
        ),
        // As a version 3 writer left them: no full-text rows (the delete trigger also drops their index entries).
        {
          sql: "DELETE FROM memory_fts_rows WHERE memory_id < 't-vector-000120' OR memory_id LIKE 'u-bare-%'",
          args: [],
        },
      ]);
    });
    const matching = () =>
      tenant.read(async (_db, client) => {
        const found = await client.execute(
          `SELECT COUNT(*) AS count FROM memory_fts WHERE memory_fts MATCH 'body : ("cafe"*)'`,
        );
        return Number(found.rows[0]!["count"]);
      });
    expect(await matching()).toBe(30);
    const calls: string[][] = [];
    const handler = handlerOf(
      tenant,
      control,
      fakeEmbedder(DIMS, (texts) => calls.push([...texts])),
    );
    const results = await runToEnd(handler, control);
    expect(results.map((result) => result.kind)).toEqual(["yield", "complete"]);
    expect(results.at(-1)).toMatchObject({
      resultSummary: { tenantId: "tenant-1", processedCount: 130 },
    });
    // The first page needed text only, so only the second page's bare memories were embedded.
    expect(calls).toHaveLength(1);
    expect(embeddedIds(calls).sort()).toEqual(bare.map((m) => m.id));
    expect(await matching()).toBe(160);
    expect(await vectorRows(tenant)).toHaveLength(160);
    // Nothing is left, and a repeat writes no second row.
    expect((await runToEnd(handler, control)).map((r) => r.kind)).toEqual([
      "complete",
    ]);
    expect(
      await tenant.read((db) =>
        db
          .selectFrom("memory_fts_rows")
          .select((eb) => eb.fn.countAll<number>().as("count"))
          .executeTakeFirstOrThrow(),
      ),
    ).toEqual({ count: 160 });
  } finally {
    await cleanup();
  }
});
