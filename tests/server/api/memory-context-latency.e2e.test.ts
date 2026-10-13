import { MEMORY_CONTEXT_K, OWNER_SEARCH_POLICY } from "@server/api/limits";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import {
  searchOwnerMemories,
  type OwnerSearchPolicy,
} from "@server/common/memory/search-owner";
import { vectorBytes } from "@server/common/memory/vectors";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import {
  assignedWindow,
  capability,
  query,
  startApi,
  workerClient,
} from "../../support/memory-context-api";
import {
  EMBEDDING_MODEL,
  openFileTenants,
  ownerMemories,
  seedOwnerMemories,
} from "../../support/owner-memories";
import { topicEmbeddings } from "../../support/vector-fixtures";

const MEMORIES = 10_000;
const CALLS = 200;
const logger = createLogger({ service: "test", strict: true });

function percentile(samples: readonly number[], p: number): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const value =
    sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
  return Math.round(value * 100) / 100;
}

function record(kind: string, samples: readonly number[]) {
  for (const [label, p] of [
    ["p50", 0.5],
    ["p95", 0.95],
  ] as const)
    logger.info("memory.context_latency", {
      kind: `${kind}_${label}`,
      count: samples.length,
      durationMs: percentile(samples, p),
    });
}

test("memory context over one tenant's 10,000 memories: latency and the index's recall are recorded", async () => {
  const api = await startApi();
  try {
    const job = await assignedWindow(api, 0, "memory-context-latency");
    // Text-like embeddings at the production width: topics in a low-dimensional space (P3-01).
    const embed = topicEmbeddings(EMBEDDING_DIMS, 20261013);
    const memories = ownerMemories(MEMORIES, [job.chatKey], embed);
    const tenants = await openFileTenants(api.tenantsRoot, EMBEDDING_DIMS);
    try {
      await tenants.write(job.tenantId, (_db, client) =>
        seedOwnerMemories(client, memories, EMBEDDING_DIMS),
      );
      const worker = workerClient(api, job.jobId, capability(api, job));
      const signal = new AbortController().signal;
      expect((await worker.claim(signal)).kind).toBe("claimed");
      const route: number[] = [];
      for (let call = -5; call < CALLS; call++) {
        const started = performance.now();
        const found = await worker.memoryContext(
          1,
          query(embed(MEMORIES + Math.max(call, 0))),
          signal,
        );
        if (call >= 0) route.push(performance.now() - started);
        expect(found).toMatchObject({
          kind: "found",
          coverage: { method: "exact", candidates: MEMORIES },
        });
        if (found.kind === "found")
          expect(found.memories).toHaveLength(MEMORY_CONTEXT_K);
      }
      record("route_exact", route);
      // The same chat through the index: neighbours of the whole tenant, then the chat's.
      const approximate: number[] = [];
      let recalled = 0;
      const queries = 100;
      for (let index = 0; index < queries; index++) {
        const vector = vectorBytes(embed(2 * MEMORIES + index));
        const search = (policy: r<OwnerSearchPolicy>) =>
          tenants.read(job.tenantId, (db) =>
            searchOwnerMemories(
              db,
              {
                chatKeys: [job.chatKey],
                vector,
                model: EMBEDDING_MODEL,
                k: MEMORY_CONTEXT_K,
              },
              policy,
            ),
          );
        const exact = new Set(
          (await search(OWNER_SEARCH_POLICY)).hits.map((hit) => hit.id),
        );
        const started = performance.now();
        const found = await search({ ...OWNER_SEARCH_POLICY, exactMaxRows: 0 });
        approximate.push(performance.now() - started);
        expect(found.coverage.method).toBe("approximate");
        recalled += found.hits.filter((hit) => exact.has(hit.id)).length;
      }
      record("search_approximate", approximate);
      logger.info("memory.context_recall", {
        kind: `top_${MEMORY_CONTEXT_K}_overfetch_${OWNER_SEARCH_POLICY.overfetch}`,
        count: MEMORIES,
        state: (recalled / (queries * MEMORY_CONTEXT_K)).toFixed(3),
      });
    } finally {
      await tenants.close();
    }
  } finally {
    await api.cleanup();
  }
}, 240_000);
