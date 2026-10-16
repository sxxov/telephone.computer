import type { CommitJob } from "@common/contracts/http/internal/commit";
import type { Job } from "@server/common/control-db/queries/jobs";
import { WindowPayload } from "@server/common/jobs/kinds";
import type { createLogger } from "@server/common/platform/logger";
import { memoryFromExtraction } from "@server/common/tenant-db/queries/memories";
import { onTenant, type TenantPool } from "./tenant";

/** The remember request a window job carries (P3-18): the request and the message to remember. */
export type RememberRef = { requestId: string; sourceMessageId: string };
/** How a request ends: the first memory citing the message, or none (nothing worth remembering). */
export type RememberEnd = { requestId: string; memoryId: string | null };

/** The request a job carries; only a window job does. */
export function rememberRefOf(job: r<Job>): RememberRef | undefined {
  if (job.kind !== "window") return undefined;
  // The payload was validated at enqueue; this re-reads the stored JSON column.
  const payload = WindowPayload.assert(JSON.parse(job.payload));
  if (
    payload.rememberRequestId === undefined ||
    payload.rememberSourceMessageId === undefined
  )
    return undefined;
  return {
    requestId: payload.rememberRequestId,
    sourceMessageId: payload.rememberSourceMessageId,
  };
}

/**
 * A fresh commit's end of the request: the first new memory citing the message
 * (memories are listed in the model's order), or null when none does.
 */
export function rememberEnd(
  ref: r<RememberRef>,
  body: r<CommitJob>,
  memoryIds: readonly string[],
): RememberEnd {
  const cited = body.citations
    .filter((citation) => citation.sourceMessageId === ref.sourceMessageId)
    .map((citation) => citation.memory);
  const first = cited.length === 0 ? undefined : Math.min(...cited);
  return {
    requestId: ref.requestId,
    memoryId: first === undefined ? null : (memoryIds[first] ?? null),
  };
}

/**
 * A replayed commit's end of the request, read from the memories the first
 * commit stored under the same extraction key, since the replay does not know
 * their ids. Null while the tenant cannot be read; the job's retry replays again.
 */
export async function rememberEndFromTenant(
  deps: r<{ pool: TenantPool; logger: ReturnType<typeof createLogger> }>,
  scope: r<{ tenantId: string; chatKey: string; jobId: string }>,
  ref: r<RememberRef>,
  extractionKey: string,
  signal: AbortSignal,
): Promise<RememberEnd | null> {
  const read = await onTenant(
    () =>
      deps.pool.read(scope.tenantId, signal, (db) =>
        memoryFromExtraction(db, {
          extractionKey,
          chatKey: scope.chatKey,
          sourceMessageId: ref.sourceMessageId,
        }),
      ),
    deps.logger,
    { jobId: scope.jobId, tenantId: scope.tenantId },
  );
  return read.kind === "ready"
    ? { requestId: ref.requestId, memoryId: read.value }
    : null;
}
