import type { ControlDb } from "@server/common/control-db/client";
import { EMBED_TASK } from "@server/common/llm/tasks";
import { systemClock } from "@server/common/platform/clock";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EmbedReplicas, type EmbedKill } from "./embed-backfill-replicas";
import { makeJobFixture } from "./job-fixture";
import { seedMemories, syntheticMemories } from "./memory-seed";
import { makeTempDir } from "./tmp";
import { LATEST_TENANT_SCHEMA } from "./tenant-db-fixture";

export type EmbedScenarioInput = {
  tenants: number;
  memoriesPerTenant: number;
  dims: number;
  replicas: number;
  leaseMs: number;
  kills: readonly EmbedKill[];
};
type Pool = ReturnType<typeof createTenantPool>;

const MODEL = EMBED_TASK.model;

async function succeeded(control: ControlDb): Promise<number> {
  const row = await control.db
    .selectFrom("jobs")
    .select(({ fn }) => fn.countAll<number>().as("count"))
    .where("kind", "=", "embed_backfill")
    .where("state", "=", "succeeded")
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

/** Every memory id the fake transport answered an embed request for, across incarnations. */
async function embeddedIds(files: readonly string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const file of files) {
    if (!existsSync(file)) continue;
    for (const line of (await readFile(file, "utf8")).split("\n")) {
      if (line.length === 0) continue;
      for (const text of JSON.parse(line) as string[])
        ids.push(/memory (\S+) about/.exec(text)![1]!);
    }
  }
  return ids;
}

/** Per tenant: memories, and the ones with a current-model vector. */
async function indexed(pool: Pool, tenantIds: readonly string[]) {
  const signal = AbortSignal.timeout(60_000);
  const counts: { memories: number; vectors: number }[] = [];
  for (const tenantId of tenantIds) {
    const result = await pool.read(tenantId, signal, async (db) => ({
      memories: (await db.selectFrom("memories").select("id").execute()).length,
      vectors: (
        await db
          .selectFrom("memory_vectors")
          .select("memory_id")
          .where("model", "=", MODEL)
          .execute()
      ).length,
    }));
    if (result.kind !== "ready") throw new Error("Tenant schema unsupported");
    counts.push(result.value);
  }
  return counts;
}

async function seedTenants(
  pool: Pool,
  tenantIds: readonly string[],
  memoriesPerTenant: number,
) {
  const signal = AbortSignal.timeout(120_000);
  const ids: string[] = [];
  for (const tenantId of tenantIds) {
    await pool.migrate(tenantId, LATEST_TENANT_SCHEMA, signal);
    const memories = syntheticMemories(`m-${tenantId}`, memoriesPerTenant);
    const written = await pool.write(tenantId, signal, (_db, client) =>
      seedMemories(client, memories),
    );
    if (written.kind !== "ready") throw new Error("Tenant schema unsupported");
    ids.push(...memories.map((memory) => memory.id));
  }
  return ids;
}

/**
 * Tenants whose memories have no vectors, one `embed_backfill` job each, and
 * API replicas that SIGKILL themselves at seeded points of a page (after its
 * write, or on its embed request) and are replaced. Returns what was embedded
 * and indexed once every job succeeded.
 */
export async function runEmbedBackfillScenario(
  input: r<EmbedScenarioInput>,
  timeoutMs: number,
) {
  const fixture = await makeJobFixture({ maxAttempts: 20 });
  const countsDirectory = await makeTempDir("telephone-computer-embed-");
  const tenantRoot = join(dirname(fileURLToPath(fixture.url)), "tenants");
  const pool = createTenantPool(
    await createFileTenantDbProvider(tenantRoot),
    systemClock,
    {
      capacity: 64,
      renewBeforeMs: 0,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 30_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(input.dims),
    createLogger({ service: "test", strict: true, sink: () => undefined }),
  );
  const replicas = new EmbedReplicas(
    {
      dims: input.dims,
      leaseMs: input.leaseMs,
      controlDbUrl: fixture.url,
      tenantRoot,
      countsDirectory,
    },
    input.kills,
  );
  try {
    const tenantIds = Array.from(
      { length: input.tenants },
      (_, index) => `tenant-${index}`,
    );
    const seeded = await seedTenants(pool, tenantIds, input.memoriesPerTenant);
    await fixture.jobs.enqueueMany(
      tenantIds.map((tenantId) => ({
        kind: "embed_backfill" as const,
        idempotencyKey: `embed_backfill:${tenantId}:${MODEL}`,
        priority: 1,
        payload: { tenantId, model: MODEL },
      })),
      fixture.signal,
    );
    const started = performance.now();
    replicas.start(input.replicas);
    await replicas.until(
      async () => (await succeeded(fixture.control)) === input.tenants,
      AbortSignal.timeout(timeoutMs),
    );
    const durationMs = performance.now() - started;
    await replicas.stop();
    return {
      seeded,
      embedded: await embeddedIds(replicas.countsFiles),
      indexed: await indexed(pool, tenantIds),
      jobs: await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "attempt"])
        .where("kind", "=", "embed_backfill")
        .execute(),
      usage: await fixture.control.db
        .selectFrom("usage_ledger")
        .select(({ fn }) => [
          fn.countAll<number>().as("rows"),
          fn.sum<number>("input_tokens").as("inputTokens"),
        ])
        .where("task", "=", "embed")
        .executeTakeFirstOrThrow(),
      kills: replicas.kills,
      durationMs,
    };
  } finally {
    await replicas.stop();
    await pool.close();
    await rm(countsDirectory, { recursive: true, force: true });
    await fixture.cleanup();
  }
}
