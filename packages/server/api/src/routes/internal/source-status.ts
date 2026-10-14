import {
  JobSourceStatusRequest,
  type JobSourceStatusResult,
} from "@common/contracts/http/internal/source-status";
import type { Job } from "@server/common/control-db/queries/jobs";
import { readCommittedSources } from "@server/common/tenant-db/queries/sources";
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
  status: 200,
  lost: 409,
  not_authorized: 403,
  tenant_unavailable: 503,
} satisfies Record<
  JobSourceStatusResult["kind"] | "tenant_unavailable",
  ContentfulStatusCode
>;
// Jobs that extract a window of the owner's chat; an edit's own revision is recorded before its job runs.
const WINDOW_KINDS: ReadonlySet<string> = new Set(["window", "history"]);

/** The owner tenant and chat whose windows this job extracts, or null. */
function windowChat(job: r<Job>) {
  const { tenant_id: tenantId, chat_key: chatKey } = job;
  return WINDOW_KINDS.has(job.kind) && tenantId !== null && chatKey !== null
    ? { tenantId, chatKey }
    : null;
}

/**
 * `POST /internal/v2/jobs/{id}/source-status` (M3b): under the job's lease,
 * which of its window's source message revisions the owner's tenant already
 * holds. A window of only those completes without a model call, so a window
 * another device already uploaded is never extracted twice.
 */
export function sourceStatusHandler(deps: r<InternalJobDeps>) {
  return async (context: Context<WorkerEnvironment>) => {
    const started = performance.now();
    const body = await workerBody(context, JobSourceStatusRequest);
    if (body instanceof Response) return body;
    const signal = context.req.raw.signal;
    const job = await deps.jobs.lease(
      leaseRef(context, body.leaseGeneration),
      signal,
    );
    if (job === null) return context.json({ kind: "lost" }, status.lost);
    const chat = windowChat(job);
    if (chat === null)
      return context.json({ kind: "not_authorized" }, status.not_authorized);
    const read = await onTenant(
      () =>
        deps.pool.read(chat.tenantId, signal, (db) =>
          readCommittedSources(db, chat.chatKey, body.messages),
        ),
      deps.logger,
      { jobId: job.id, tenantId: chat.tenantId },
    );
    if (read.kind === "tenant_unavailable")
      return context.json(read, status.tenant_unavailable);
    deps.logger.info("source.status_read", {
      requestId: context.get("requestId"),
      jobId: job.id,
      tenantId: chat.tenantId,
      count: read.value.filter((committed) => committed).length,
      durationMs: Math.round(performance.now() - started),
    });
    const answer: JobSourceStatusResult = {
      kind: "status",
      committed: read.value,
    };
    return context.json(answer, status.status);
  };
}
