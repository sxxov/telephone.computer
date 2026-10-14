import {
  CommitJob,
  type CommitJobResult,
} from "@common/contracts/http/internal/commit";
import type { ControlDb } from "@server/common/control-db/client";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { applyCommit, type CommitOutcome } from "../../commit/apply";
import {
  workerBody,
  type InternalJobDeps,
  type WorkerEnvironment,
} from "./common";

const status = {
  committed: 200,
  already_committed: 200,
  stale_fence: 409,
  lost: 409,
  tenant_unavailable: 503,
  // The tenant's migration is queued; the worker retries the commit under its lease after Retry-After.
  schema_migrating: 503,
  invalid_request: 400,
  source_changed: 409,
  source_rejected: 409,
} satisfies Record<
  CommitJobResult["kind"] | CommitOutcome["kind"],
  ContentfulStatusCode
>;

/** Counts what a committed window's extraction left out, so no drop is silent (AP-04). */
function countExtraction(deps: r<InternalJobDeps>, body: r<CommitJob>): void {
  const counts = body.extraction;
  if (counts === undefined) return;
  const metrics = deps.extractionMetrics;
  metrics.mediaSkipped.inc(counts.mediaSkipped);
  metrics.textTruncated.inc(counts.textTruncated);
  for (const [code, count] of Object.entries(counts.rejected))
    metrics.rejected.inc(count, { code });
}

/** Counts a committed window's replyability by outcome and the ids it dropped (AP-04). */
function countReplyability(deps: r<InternalJobDeps>, body: r<CommitJob>): void {
  const counts = body.replyabilityCounts;
  if (counts === undefined) return;
  const { targets, rejectedIds } = deps.replyabilityMetrics;
  targets.inc(counts.flagged, { state: "flagged" });
  targets.inc(counts.targets - counts.flagged - counts.unanswered, {
    state: "not_flagged",
  });
  targets.inc(counts.unanswered, { state: "unanswered" });
  targets.inc(counts.withoutText, { state: "without_text" });
  rejectedIds.inc(counts.foreignIds, { code: "foreign" });
  rejectedIds.inc(counts.duplicateIds, { code: "duplicate" });
}

/** Counts a committed window's generated options and what it left to read misses (AP-04). */
function countSuggestions(deps: r<InternalJobDeps>, body: r<CommitJob>): void {
  const counts = body.suggestionCounts;
  if (counts === undefined) return;
  const { targets, shortfall } = deps.suggestionMetrics;
  targets.inc(counts.generated, { state: "generated" });
  targets.inc(counts.skipped, { state: "skipped" });
  shortfall.inc(counts.shortfall);
}

/**
 * `POST /internal/v2/jobs/{id}/commit`: one window's derived results, written
 * under the chat's fence and the job's lease, idempotent on the extraction key.
 */
export function commitHandler(deps: r<InternalJobDeps>, control: ControlDb) {
  return async (context: Context<WorkerEnvironment>) => {
    const started = performance.now();
    const body = await workerBody(context, CommitJob);
    if (body instanceof Response) return body;
    const worker = context.get("worker");
    const outcome = await applyCommit(
      deps,
      control,
      worker,
      body,
      context.req.raw.signal,
    );
    if (outcome.kind === "committed") {
      countExtraction(deps, body);
      countReplyability(deps, body);
      countSuggestions(deps, body);
    }
    deps.logger.info("commit.applied", {
      requestId: context.get("requestId"),
      jobId: worker.jobId,
      state: outcome.kind,
      count: body.memories.length,
      durationMs: Math.round(performance.now() - started),
    });
    // Whole seconds (RFC 9110): the worker waits this long, its lease renewed, before it commits again (P3-12).
    if (outcome.kind === "schema_migrating")
      context.header(
        "Retry-After",
        String(Math.ceil(deps.schemaWait.retryAfterMs / 1000)),
      );
    return context.json(outcome, status[outcome.kind]);
  };
}
