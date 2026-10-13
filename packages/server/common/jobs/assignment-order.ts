import type { AssignmentOrder } from "@server/common/control-db/queries/machines";

/**
 * Worker kinds in the order the machine manager gives them machines (target
 * §4.4): live windows first, so a user's new messages never wait behind an
 * import; then refinements and suggestions a user is waiting on; then source
 * edits; history last.
 */
const WORKER_KIND_ORDER = [
  "window",
  "refine",
  "suggest",
  "source_change",
  "history",
] as const;

/**
 * The assignment order: kinds in `WORKER_KIND_ORDER`; within a kind, priority
 * then age. History jobs go round-robin across tenants, the tenant with the
 * fewest running worker jobs first, each chat's runs oldest window first, and
 * no tenant holds more than `maxRunningHistoryJobsPerTenant` machines for
 * history at once. `MAX_QUEUED_JOBS` bounds the queue at enqueue (target §4.5).
 */
export function assignmentOrder(
  maxRunningHistoryJobsPerTenant: number,
): AssignmentOrder {
  if (
    !Number.isSafeInteger(maxRunningHistoryJobsPerTenant) ||
    maxRunningHistoryJobsPerTenant < 1
  )
    throw new RangeError(
      "The per-tenant history cap must be a positive integer",
    );
  return { kinds: WORKER_KIND_ORDER, maxRunningHistoryJobsPerTenant };
}
