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
  indexMemoryText,
  indexMemoryVectors,
  readUnindexedMemories,
} from "@server/common/tenant-db/queries/memory-index";
import {
  runTenantBatch,
  type TenantStatement,
} from "@server/common/tenant-db/queries/statements";
import { LLM_LIMIT_PROBE_MS } from "../limits";
import type { LlmBudget } from "../llm-budget";
import {
  awaitWriteSchema,
  type SchemaWait,
  type TenantPool,
} from "../commit/tenant";
import {
  RetryableFailure,
  type ControlHandler,
} from "../schedulers/control-jobs";

type EmbedBackfillDeps = {
  pool: TenantPool;
  embedder: Embedder;
  /** OpenAI's spend limit as the API knows it (C141); a handler built without one runs ungated. */
  budget?: LlmBudget;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
  /** Memories embedded per gateway call and written per tenant batch. */
  pageSize: number;
  /** A tenant behind the write schema has no index tables to fill yet: its migration is queued and the job requeues. */
  schemaWait: SchemaWait;
};
type Page = readonly r<{
  id: string;
  chatKey: string;
  content: string;
  needsVector: number;
  needsText: number;
}>[];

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

/**
 * Embeds the page's memories that lack a current vector, in one gateway call;
 * none when all have one. A failed call's usage is recorded too: a funded
 * request may have been billed (ai-provider.md keeps its reserved cost).
 */
async function embedPage(
  deps: r<EmbedBackfillDeps>,
  control: ControlDb,
  job: r<Job>,
  tenantId: string,
  page: Page,
  signal: AbortSignal,
): Promise<
  | { kind: "embedded"; statements: TenantStatement[]; effects: JobEffects }
  | { kind: "failed"; errorCode: string; effects: JobEffects }
  | { kind: "held" }
> {
  const missing = page.filter((memory) => memory.needsVector === 1);
  if (missing.length === 0)
    return { kind: "embedded", statements: [], effects: [] };
  const { model, dims } = deps.embedder.embedding;
  const embedded = await deps.embedder.embed(
    missing.map((memory) => memory.content),
    {
      tenantId,
      // One logical request per lease; the gateway never resends a funded one.
      idempotencyKey: `embed_backfill.${job.id}.${job.lease_generation}`,
      signal,
    },
  );
  // OpenAI refused for its spend limit (the embedder recorded it): no call ran, so there is no usage to keep.
  if (embedded.kind === "spend_limited") return { kind: "held" };
  const effects = usageEffects(deps, control, job, tenantId, embedded.usage);
  if (embedded.kind !== "ok") {
    // Thrown, so the runner retries the job with backoff; either way the fail records the call's usage.
    if (embedded.retryable) throw new RetryableFailure("embed_failed", effects);
    return { kind: "failed", errorCode: `embed_${embedded.kind}`, effects };
  }
  return {
    kind: "embedded",
    statements: indexMemoryVectors(
      missing.map((memory, index) => ({
        memoryId: memory.id,
        model,
        dims,
        embedding: vectorBytes(embedded.value[index]!),
      })),
    ),
    effects,
  };
}

/**
 * Indexes one page: the full-text rows of memories without one (local work,
 * no model call) and the vectors of memories without a current one, written
 * in one tenant batch.
 */
async function indexPage(
  deps: r<EmbedBackfillDeps>,
  control: ControlDb,
  job: r<Job>,
  tenantId: string,
  page: Page,
  signal: AbortSignal,
): Promise<
  | { kind: "written"; effects: JobEffects }
  | { kind: "failed"; errorCode: string; effects: JobEffects }
  | { kind: "held" }
> {
  const vectors = await embedPage(deps, control, job, tenantId, page, signal);
  if (vectors.kind === "failed" || vectors.kind === "held") return vectors;
  const statements = [
    ...indexMemoryText(
      page
        .filter((memory) => memory.needsText === 1)
        .map((memory) => ({
          memoryId: memory.id,
          chatKey: memory.chatKey,
          content: memory.content,
        })),
    ),
    ...vectors.statements,
  ];
  // The embedding is paid for: a failed write still records its usage, and the runner retries the job.
  const written = await deps.pool
    .write(tenantId, signal, (_db, client) =>
      runTenantBatch(client, statements),
    )
    .catch((error: unknown) => {
      throw new RetryableFailure("tenant_write_failed", vectors.effects, {
        cause: error,
      });
    });
  if (written.kind !== "ready")
    throw new RetryableFailure("tenant_schema_unsupported", vectors.effects);
  return { kind: "written", effects: vectors.effects };
}

/**
 * `embed_backfill` (target §5.2, ai-provider.md: reindex separately from
 * memory history) fills both retrieval indexes: it reads one page of the
 * tenant's active memories that have no vector for the current model or no
 * full-text row (P3-05b), embeds the former, indexes the latter's text, writes
 * the page in one tenant batch, then yields with the page's last id as
 * progress, or completes after a short page. A crash before the yield repeats
 * the read, which skips the memories already written, so every memory is
 * embedded once per model and its text indexed once.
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
    // OpenAI's spend limit is held: the job is accepted work, so it waits for the hold to end with its attempt
    // returned, and no model call is made.
    const check = await deps.budget?.admit();
    if (check?.kind === "reached")
      return { kind: "requeue", retryAfterMs: check.retryAfterSeconds * 1000 };
    // Before the page is read or embedded: the read names the text index, and no model call is wasted.
    const writable = await awaitWriteSchema(
      deps.pool,
      deps.schemaWait,
      deps.logger,
      { jobId: job.id, tenantId },
      signal,
    );
    if (writable.kind === "schema_migrating")
      return { kind: "requeue", retryAfterMs: deps.schemaWait.retryAfterMs };
    // Thrown, so the runner retries the job with backoff.
    if (writable.kind !== "ready") throw new AppError("tenant_unavailable", {});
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
      // The refusal came from this very call: the job waits for the probe interval, as one held at the start.
      if (indexed.kind === "held")
        return { kind: "requeue", retryAfterMs: LLM_LIMIT_PROBE_MS };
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
