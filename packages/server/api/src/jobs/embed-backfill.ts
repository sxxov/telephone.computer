import type { ControlDb } from "@server/common/control-db/client";
import type { Job, JobEffects } from "@server/common/control-db/queries/jobs";
import { recordUsage } from "@server/common/control-db/queries/usage";
import { EmbedBackfillPayload, PagedProgress } from "@server/common/jobs/kinds";
import type { Embedder } from "@server/common/llm/gateway";
import type { Usage } from "@server/common/llm/result";
import { vectorBytes } from "@server/common/memory/vectors";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import {
  indexMemoryVectors,
  readUnindexedMemories,
} from "@server/common/tenant-db/queries/memory-index";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import type { TenantPool } from "../commit/tenant";
import type { ControlHandler } from "../schedulers/control-jobs";

type EmbedBackfillDeps = {
  pool: TenantPool;
  embedder: Embedder;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
  /** Memories embedded per gateway call and written per tenant batch. */
  pageSize: number;
};
type Page = readonly r<{ id: string; content: string }>[];

/**
 * The page's usage, recorded with the claim's progress (target §1: callers
 * write usage to the ledger). The ledger's attempt is the claim's lease
 * generation: a yielding job claims once per page, and each claim's usage is
 * its own row. Platform work has no funding group.
 */
function usageEffects(
  deps: r<EmbedBackfillDeps>,
  control: ControlDb,
  job: r<Job>,
  tenantId: string,
  usage: r<Usage>,
): JobEffects {
  return recordUsage(
    control,
    {
      jobId: job.id,
      groupId: null,
      tenantId,
      attempt: job.lease_generation,
      now: deps.clock.now(),
    },
    [
      {
        task: "embed",
        model: deps.embedder.embedding.model,
        usageKnown: usage.known,
        inputTokens: usage.known ? usage.inputTokens : 0,
        outputTokens: 0,
        reasoningTokens: 0,
        cachedTokens: 0,
        costMicros: usage.known ? usage.costMicros : 0,
        reservedCostMicros: usage.known ? 0 : usage.reservedCostMicros,
      },
    ],
  );
}

/** Embeds one page through the gateway and writes its vectors in one tenant batch. */
async function indexPage(
  deps: r<EmbedBackfillDeps>,
  control: ControlDb,
  job: r<Job>,
  tenantId: string,
  page: Page,
  signal: AbortSignal,
): Promise<
  | { kind: "written"; effects: JobEffects }
  | { kind: "failed"; errorCode: string }
> {
  const { model, dims } = deps.embedder.embedding;
  const embedded = await deps.embedder.embed(
    page.map((memory) => memory.content),
    {
      tenantId,
      // One logical request per lease; the gateway never resends a funded one.
      idempotencyKey: `embed_backfill.${job.id}.${job.lease_generation}`,
      signal,
    },
  );
  if (embedded.kind !== "ok") {
    // Thrown, so the runner retries the job with backoff.
    if (embedded.retryable) throw new AppError("embed_failed", {});
    return { kind: "failed", errorCode: `embed_${embedded.kind}` };
  }
  const statements = indexMemoryVectors(
    page.map((memory, index) => ({
      memoryId: memory.id,
      model,
      dims,
      embedding: vectorBytes(embedded.value[index]!),
    })),
  );
  const written = await deps.pool.write(tenantId, signal, (_db, client) =>
    runTenantBatch(client, statements),
  );
  if (written.kind !== "ready")
    throw new AppError("tenant_schema_unsupported", {});
  return {
    kind: "written",
    effects: usageEffects(deps, control, job, tenantId, embedded.usage),
  };
}

/**
 * `embed_backfill` (target §5.2, ai-provider.md: reindex separately from
 * memory history): embeds one page of the tenant's active memories that have
 * no vector for the current model, writes the page in one tenant batch, then
 * yields with the page's last id as progress, or completes after a short page.
 * A crash before the yield repeats the read, which skips the memories already
 * written, so every memory is embedded once per model.
 */
export function createEmbedBackfillHandler(
  deps: r<EmbedBackfillDeps>,
  /** The usage ledger's database. */
  control: ControlDb,
): ControlHandler {
  return async (job, signal) => {
    const started = deps.clock.now();
    const { tenantId, model } = EmbedBackfillPayload.assert(
      JSON.parse(job.payload),
    );
    // Enqueued for a model this replica no longer embeds with; that model's vectors are retired.
    if (model !== deps.embedder.embedding.model)
      return { kind: "failed", errorCode: "embedding_model_changed" };
    const progress = PagedProgress.assert(JSON.parse(job.progress));
    const read = await deps.pool.read(tenantId, signal, (db) =>
      readUnindexedMemories(db, {
        model,
        afterId: progress.lastId ?? "",
        limit: deps.pageSize,
      }),
    );
    if (read.kind !== "ready")
      throw new AppError("tenant_schema_unsupported", {});
    const page = read.value;
    let effects: JobEffects = [];
    if (page.length > 0) {
      const indexed = await indexPage(
        deps,
        control,
        job,
        tenantId,
        page,
        signal,
      );
      if (indexed.kind === "failed") return indexed;
      effects = indexed.effects;
    }
    deps.logger.info("embed.backfill_page", {
      jobId: job.id,
      tenantId,
      model,
      count: page.length,
      durationMs: deps.clock.now() - started,
    });
    const processedCount = (progress.processedCount ?? 0) + page.length;
    if (page.length < deps.pageSize)
      return {
        kind: "complete",
        resultSummary: { tenantId, processedCount },
        effects,
      };
    return {
      kind: "yield",
      progress: { lastId: page.at(-1)!.id, processedCount },
      effects,
    };
  };
}
