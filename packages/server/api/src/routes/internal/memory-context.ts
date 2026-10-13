import {
  MemoryContextRequest,
  type MemoryContextResult,
} from "@common/contracts/http/internal/memory-context";
import type { Job } from "@server/common/control-db/queries/jobs";
import { searchOwnerMemories } from "@server/common/memory/search-owner";
import { decodeVector, usableVector } from "@server/common/memory/vectors";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { onTenant } from "../../commit/tenant";
import {
  leaseRef,
  workerBody,
  type InternalJobDeps,
  type WorkerEnvironment,
} from "./common";

const status = {
  found: 200,
  lost: 409,
  not_authorized: 403,
  invalid_request: 400,
  tenant_unavailable: 503,
} satisfies Record<
  MemoryContextResult["kind"] | "invalid_request" | "tenant_unavailable",
  ContentfulStatusCode
>;
// Jobs that process one of the owner's chats; `suggest` and `refine` read memories through group search.
const OWNER_CHAT_KINDS: ReadonlySet<string> = new Set([
  "window",
  "history",
  "source_change",
]);

/** The owner tenant and chat this job may search, or null when it holds none. */
function ownerChat(job: r<Job>) {
  const { tenant_id: tenantId, chat_key: chatKey } = job;
  return OWNER_CHAT_KINDS.has(job.kind) && tenantId !== null && chatKey !== null
    ? { tenantId, chatKey }
    : null;
}

/**
 * `POST /internal/v2/jobs/{id}/memory-context` (target §4.1 step 6): under
 * the job's lease, the top `k` active memories of the job's chat nearest to
 * the window's embedding, read from the owner's tenant DB, with coverage.
 */
export function memoryContextHandler(deps: r<InternalJobDeps>) {
  return async (context: Context<WorkerEnvironment>) => {
    const started = performance.now();
    const body = await workerBody(context, MemoryContextRequest);
    if (body instanceof Response) return body;
    const signal = context.req.raw.signal;
    const job = await deps.jobs.lease(
      leaseRef(context, body.leaseGeneration),
      signal,
    );
    if (job === null) return context.json({ kind: "lost" }, status.lost);
    const owner = ownerChat(job);
    if (owner === null)
      return context.json({ kind: "not_authorized" }, status.not_authorized);
    const vector = decodeVector(body.vector.values);
    // A worker on another embedding model (an old image mid-deploy) would compare unlike vectors.
    if (
      body.vector.model !== deps.embedding.model ||
      body.vector.dims !== deps.embedding.dims ||
      !usableVector(vector, deps.embedding.dims)
    )
      return context.json({ kind: "invalid_request" }, status.invalid_request);
    const found = await onTenant(
      () =>
        deps.pool.read(owner.tenantId, signal, (db) =>
          searchOwnerMemories(
            db,
            {
              chatKeys: [owner.chatKey],
              vector,
              model: deps.embedding.model,
              k: deps.memoryContext.k,
            },
            deps.memoryContext.search,
          ),
        ),
      deps.logger,
      { jobId: job.id, tenantId: owner.tenantId },
    );
    if (found.kind === "tenant_unavailable")
      return context.json(found, status.tenant_unavailable);
    const { hits, coverage } = found.value;
    deps.logger.info("memory.context_searched", {
      requestId: context.get("requestId"),
      jobId: job.id,
      tenantId: owner.tenantId,
      kind: coverage.method,
      count: hits.length,
      durationMs: Math.round(performance.now() - started),
    });
    const answer: MemoryContextResult = {
      kind: "found",
      memories: hits.map((hit) => ({
        id: hit.id,
        text: hit.content,
        speakerRef: hit.speakerRef,
        subjectRef: hit.subjectRef,
        sourceStartAt: hit.sourceStartAt,
        sourceEndAt: hit.sourceEndAt,
        score: hit.score,
        citations: hit.citations,
        calendar: hit.calendar,
      })),
      coverage,
    };
    return context.json(answer, status.found);
  };
}
