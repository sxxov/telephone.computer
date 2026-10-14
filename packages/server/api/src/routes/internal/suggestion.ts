import type { LeaseResult } from "@common/contracts/http/internal/jobs";
import { CompleteSuggestion } from "@common/contracts/http/internal/suggestion";
import type { ControlDb } from "@server/common/control-db/client";
import type { Job } from "@server/common/control-db/queries/jobs";
import {
  cacheSuggestion,
  releaseSuggestKey,
} from "@server/common/control-db/queries/suggestion-cache";
import { recordUsage } from "@server/common/control-db/queries/usage";
import { SuggestPayload } from "@server/common/jobs/kinds";
import { uuidv7 } from "@server/common/platform/ids";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  leaseAnswer,
  leaseRef,
  workerBody,
  type InternalJobDeps,
  type WorkerEnvironment,
} from "./common";

const status = {
  ok: 200,
  lost: 409,
  invalid_request: 400,
} satisfies Record<
  LeaseResult["kind"] | "invalid_request",
  ContentfulStatusCode
>;

/**
 * The batch that completes a `suggest` job: its options cached under the
 * job's group and target (only while the searched access epoch is current and
 * no dependency was invalidated since; a later generation is kept), the
 * attempt's usage, and the release of its single-flight key.
 */
function effects(
  control: ControlDb,
  job: r<Job>,
  body: r<CompleteSuggestion>,
  now: number,
) {
  // The payload was validated at enqueue; this re-reads the stored JSON column.
  const payload = SuggestPayload.assert(JSON.parse(job.payload));
  return [
    ...cacheSuggestion(control, {
      id: uuidv7(),
      groupId: payload.groupId,
      targetKey: payload.targetKey,
      modelRev: body.modelRev,
      promptRev: body.promptRev,
      accessEpoch: body.accessEpoch,
      options: JSON.stringify(body.options),
      coverage: JSON.stringify(body.coverage),
      createdAt: now,
      generation: job.id,
      dependencies: body.dependencies,
    }),
    ...recordUsage(
      control,
      {
        jobId: job.id,
        groupId: job.group_id,
        tenantId: job.tenant_id,
        attempt: job.attempt,
        now,
      },
      body.usage,
    ),
    releaseSuggestKey(control, job.id),
  ];
}

/**
 * `POST /internal/v2/jobs/{id}/suggestion` (target §4.2): a `suggest` job's
 * options for its target, written in the batch that completes the job under
 * its lease. A stale epoch or an invalidated dependency writes no row; the
 * job still completes, and the next read asks again.
 */
export function suggestionHandler(
  deps: r<InternalJobDeps>,
  control: ControlDb,
) {
  return async (context: Context<WorkerEnvironment>) => {
    const body = await workerBody(context, CompleteSuggestion);
    if (body instanceof Response) return body;
    const signal = context.req.raw.signal;
    const lease = leaseRef(context, body.leaseGeneration);
    const job = await deps.jobs.lease(lease, signal);
    if (job === null) return leaseAnswer(context, "lost", status);
    if (job.kind !== "suggest")
      return leaseAnswer(context, "invalid_request", status);
    const result = await deps.jobs.complete(
      {
        ...lease,
        resultSummary: {
          suggestedCount: body.options.length,
          suggestionShortfall: body.shortfall,
        },
        effects: effects(control, job, body, deps.clock.now()),
      },
      signal,
    );
    if (result.kind === "ok") {
      deps.suggestionMetrics.targets.inc(1, { state: "generated" });
      deps.suggestionMetrics.shortfall.inc(body.shortfall);
    }
    deps.logger.info("suggestion.completed", {
      requestId: context.get("requestId"),
      jobId: job.id,
      ...(job.group_id === null ? {} : { groupId: job.group_id }),
      state: result.kind,
      count: body.options.length,
    });
    return leaseAnswer(context, result.kind, status);
  };
}
