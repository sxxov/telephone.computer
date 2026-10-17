import { type } from "arktype";
import { Unauthenticated } from "./errors";
import { OpaqueId } from "../source";

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

/**
 * Where a Space's history import stands (BP-04, C134), for the member reading it, from the Space's usage and the
 * member's own pause:
 * - `exhausted`: the import gift and the period's messages are spent, so nothing more is memorised until the period
 *   ends, a renewal or an upgrade (live messages stop too);
 * - `manual_paused`: this member paused their own history;
 * - `auto_paused`: history used the import gift and its share of the period's messages and the Space has not
 *   continued, so history waits while live messages keep flowing;
 * - `running`: history may go on.
 * The order is the order of precedence.
 */
const HistoryState = type(
  "'running' | 'auto_paused' | 'manual_paused' | 'exhausted'",
);

/**
 * One Space's message usage in its current period (the entitlement's billing period, or the UTC calendar month),
 * content-free counts: `quota` is the plan's messages; `liveUsed` and `historyUsed` the messages committed, the gift's
 * share of `historyUsed` being what `giftTotal - giftLeft` spent; `quotaLeft` what the quota can still take (committed
 * messages only, never negative); `historyLimit` the most of the quota history may spend before it pauses itself (the
 * plan's share, or all of it once the Space continued, `continued`). `canContinue` says whether this member may
 * continue (the owner and admins); a paused or resumed history is the member's own. `resetsAt` is when the period ends.
 */
export const SpaceUsage = type({
  "+": "reject",
  kind: "'usage'",
  resetsAt: "string.date.iso",
  quota: Count,
  quotaLeft: Count,
  liveUsed: Count,
  historyUsed: Count,
  giftTotal: Count,
  giftLeft: Count,
  historyLimit: Count,
  continued: "boolean",
  canContinue: "boolean",
  historyState: HistoryState,
});
export type SpaceUsage = typeof SpaceUsage.infer;

const NotAuthorized = type({ "+": "reject", kind: "'not_authorized'" });

/** `GET /v2/groups/{groupId}/usage`: any member of the Space. */
export const ReadSpaceUsageResult =
  SpaceUsage.or(NotAuthorized).or(Unauthenticated);
export type ReadSpaceUsageResult = typeof ReadSpaceUsageResult.infer;

export const HistoryControlParams = type({
  "+": "reject",
  groupId: OpaqueId,
  action: "'continue' | 'pause' | 'resume'",
});

/**
 * `POST /v2/groups/{groupId}/history/{continue|pause|resume}` (BP-04): the Space's usage after the change, like the
 * read. `continue` lets history use the rest of this period (the owner or an admin); `pause` and `resume` are the
 * caller's own history in the Space (any member). Each is idempotent. `not_authorized`: not a member of the Space,
 * or a member who may not continue.
 */
export const HistoryControlResult =
  SpaceUsage.or(NotAuthorized).or(Unauthenticated);
export type HistoryControlResult = typeof HistoryControlResult.infer;
