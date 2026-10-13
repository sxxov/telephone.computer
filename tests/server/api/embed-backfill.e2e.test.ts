import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import type { EmbedKill } from "../../support/embed-backfill-replicas";
import { runEmbedBackfillScenario } from "../../support/embed-backfill-scenario";
import { createSeededJobRandom } from "../../support/job-fixture";

test("a backfill over 10 tenants with 1,000 memories each resumes after kill -9 and embeds each memory exactly once", async () => {
  const random = createSeededJobRandom(13);
  // Alternating seeded kills: right after a page's write, and on an embed request before its answer.
  const kills: EmbedKill[] = Array.from({ length: 6 }, (_, index) =>
    index % 2 === 0
      ? { afterPage: 1 + Math.floor(random() * 3) }
      : { beforeCall: 1 + Math.floor(random() * 3) },
  );
  const input = {
    tenants: 10,
    memoriesPerTenant: 1000,
    dims: 8,
    replicas: 2,
    leaseMs: 2000,
    kills,
  };
  const result = await runEmbedBackfillScenario(input, 150_000);
  // Every seeded kill happened (two replicas, so in either order).
  const sorted = (list: readonly EmbedKill[]) =>
    list.map((kill) => JSON.stringify(kill)).sort();
  expect(sorted(result.kills)).toEqual(sorted(kills));
  // The fake transport answered each memory once, kills and resumes included.
  expect(result.embedded).toHaveLength(result.seeded.length);
  expect(new Set(result.embedded)).toEqual(new Set(result.seeded));
  expect(result.indexed).toEqual(
    Array.from({ length: input.tenants }, () => ({
      memories: input.memoriesPerTenant,
      vectors: input.memoriesPerTenant,
    })),
  );
  expect(result.jobs.every((job) => job.state === "succeeded")).toBe(true);
  // Each claim records its page's usage with its progress; a kill after the write loses at most that page's row.
  const lost = kills.filter((kill) => "afterPage" in kill).length;
  const pages = (input.tenants * input.memoriesPerTenant) / 100;
  expect(Number(result.usage.rows)).toBeGreaterThanOrEqual(pages - lost);
  expect(Number(result.usage.rows)).toBeLessThanOrEqual(pages);
  // The fake transport bills 8 tokens per text.
  expect(Number(result.usage.inputTokens)).toBe(
    Number(result.usage.rows) * 800,
  );
  createLogger({ service: "test", strict: true }).info(
    "embed.backfill_completed",
    {
      count: result.seeded.length,
      durationMs: Math.round(result.durationMs),
      attempt: Math.max(...result.jobs.map((job) => job.attempt)),
    },
  );
}, 180_000);
