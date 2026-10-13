import type { createEligibilityQueries } from "@server/common/control-db/queries/eligibility";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createTenantPool } from "@server/common/tenant-db/pool";
import {
  searchOwnerMemories,
  type OwnerSearchPolicy,
  type OwnerSearchResult,
} from "./search-owner";

/** The caller's limits (target §12: libraries take them as parameters). */
export type GroupSearchPolicy = {
  /** At most this many owner searches run at once. */
  concurrency: number;
  /** Each owner search ends after this long, inside the caller's deadline. */
  tenantTimeoutMs: number;
  /** How each owner search ranks its chats. */
  owner: OwnerSearchPolicy;
};
export type GroupSearchContext = {
  eligibility: Pick<
    ReturnType<typeof createEligibilityQueries>,
    "eligible" | "accessEpoch"
  >;
  /** Owner tenant DBs, read through the pool's cached read clients. */
  pool: Pick<ReturnType<typeof createTenantPool>, "read">;
  logger: ReturnType<typeof createLogger>;
  policy: GroupSearchPolicy;
};
export type GroupSearch = {
  groupId: string;
  /** The member the search runs for; it must be a member of the group. */
  actor: string;
  /** The query embedding as `F32_BLOB` bytes, and the model it comes from. */
  query: { vector: Uint8Array; model: string };
  k: number;
  /** The caller's deadline: owners not searched by then are reported as timed out. */
  deadline: AbortSignal;
  /**
   * One of the actor's own chats, such as a suggestion target's. When it is
   * one of the actor's eligible chats, the actor's search also ranks it on
   * its own and its top `k` join the hits beside the group's top `k`, so
   * other members' memories never crowd out the chat's own.
   */
  focus?: string;
};
type OwnerHit = OwnerSearchResult["hits"][number];
type GroupMemoryHit = r<OwnerHit & { ownerTenantId: string }>;
/**
 * How much of the group the search covered: `owners` is the eligible owners;
 * `ownersSearched` those whose memories were ranked; `timedOut` those a
 * deadline ended (their own or the caller's, also before they started); the
 * rest failed and were logged. `truncated` says a searched owner's chats held
 * more memories than its search ranks exactly, so it ranked index neighbours.
 */
type GroupSearchCoverage = {
  owners: number;
  ownersSearched: number;
  timedOut: number;
  truncated: boolean;
};
export type GroupSearchResult =
  | {
      kind: "found";
      /** The access epoch the hits were authorized under; a cache write must still match it. */
      accessEpoch: number;
      hits: GroupMemoryHit[];
      coverage: GroupSearchCoverage;
    }
  | { kind: "not_authorized" }
  | { kind: "access_changed" };
type Owner = { tenantId: string; chatKeys: readonly string[] };
type OwnerOutcome =
  | { kind: "searched"; result: OwnerSearchResult; focused?: OwnerSearchResult }
  | { kind: "timed_out" | "failed" | "skipped" };

/** The focus chat when `owner` is the actor and shares it with the group. */
function focusOf(search: r<GroupSearch>, owner: r<Owner>): string | undefined {
  const { focus } = search;
  return focus !== undefined &&
    owner.tenantId === search.actor &&
    owner.chatKeys.includes(focus)
    ? focus
    : undefined;
}

/** The owner's search, plus the focus chat's on its own when there is one. */
async function ownerSearches(
  db: Parameters<typeof searchOwnerMemories>[0],
  search: r<GroupSearch>,
  owner: r<Owner>,
  policy: r<OwnerSearchPolicy>,
): Promise<{ result: OwnerSearchResult; focused?: OwnerSearchResult }> {
  const ranked = (chatKeys: readonly string[]) =>
    searchOwnerMemories(
      db,
      {
        chatKeys,
        vector: search.query.vector,
        model: search.query.model,
        k: search.k,
      },
      policy,
    );
  const result = await ranked(owner.chatKeys);
  const focus = focusOf(search, owner);
  if (focus === undefined) return { result };
  // The focus chat is the owner's only shared chat: its search was the focused one.
  if (owner.chatKeys.length === 1) return { result, focused: result };
  return { result, focused: await ranked([focus]) };
}

async function searchOwner(
  context: r<GroupSearchContext>,
  search: r<GroupSearch>,
  owner: r<Owner>,
): Promise<OwnerOutcome> {
  if (search.deadline.aborted) return { kind: "skipped" };
  const { logger, policy } = context;
  const signal = AbortSignal.any([
    search.deadline,
    AbortSignal.timeout(policy.tenantTimeoutMs),
  ]);
  const started = performance.now();
  const fields = { groupId: search.groupId, tenantId: owner.tenantId };
  try {
    const found = await context.pool.read(owner.tenantId, signal, (db) =>
      ownerSearches(db, search, owner, policy.owner),
    );
    if (found.kind === "ready") return { kind: "searched", ...found.value };
    logger.warn("memory.group_owner_failed", { ...fields, code: found.kind });
    return { kind: "failed" };
  } catch (error) {
    const durationMs = Math.round(performance.now() - started);
    // One owner's failure is counted in coverage, never the group's refusal (C19).
    if (signal.aborted) {
      logger.warn("memory.group_owner_timed_out", { ...fields, durationMs });
      return { kind: "timed_out" };
    }
    logger.error("memory.group_owner_failed", {
      ...fields,
      ...errorFields(error),
      durationMs,
    });
    return { kind: "failed" };
  }
}

/** Searches every owner, at most `concurrency` at once, in owner order. */
async function fanOut(
  context: r<GroupSearchContext>,
  search: r<GroupSearch>,
  owners: r<readonly Owner[]>,
): Promise<OwnerOutcome[]> {
  const outcomes: OwnerOutcome[] = [];
  let next = 0;
  const lane = async () => {
    while (next < owners.length) {
      const index = next++;
      outcomes[index] = await searchOwner(context, search, owners[index]!);
    }
  };
  const lanes = Math.min(context.policy.concurrency, owners.length);
  await Promise.all(Array.from({ length: lanes }, lane));
  return outcomes;
}

function byScore(a: GroupMemoryHit, b: GroupMemoryHit): number {
  return (
    b.score - a.score ||
    a.ownerTenantId.localeCompare(b.ownerTenantId) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * The top `k` hits of all searched owners by score, then the focus chat's
 * hits not among them, ordered by score; and the search's coverage.
 */
function merged(
  owners: r<readonly Owner[]>,
  outcomes: r<readonly OwnerOutcome[]>,
  k: number,
) {
  const hits: GroupMemoryHit[] = [];
  const focused: GroupMemoryHit[] = [];
  const coverage = {
    owners: owners.length,
    ownersSearched: 0,
    timedOut: 0,
    truncated: false,
  };
  for (const [index, outcome] of outcomes.entries()) {
    if (outcome.kind === "timed_out" || outcome.kind === "skipped")
      coverage.timedOut++;
    if (outcome.kind !== "searched") continue;
    coverage.ownersSearched++;
    const results = [outcome.result, outcome.focused ?? outcome.result];
    if (results.some((result) => result.coverage.method === "approximate"))
      coverage.truncated = true;
    const ownerTenantId = owners[index]!.tenantId;
    for (const hit of outcome.result.hits) hits.push({ ...hit, ownerTenantId });
    for (const hit of outcome.focused?.hits ?? [])
      focused.push({ ...hit, ownerTenantId });
  }
  const top = hits.sort(byScore).slice(0, k);
  const kept = new Set(top.map((hit) => `${hit.ownerTenantId}:${hit.id}`));
  for (const hit of focused)
    if (!kept.has(`${hit.ownerTenantId}:${hit.id}`)) top.push(hit);
  return { hits: top.sort(byScore), coverage };
}

/**
 * The top `k` memories nearest the query across the group's eligible owners
 * (target §6.2), and the focus chat's own top `k` when the group shares it.
 * Eligibility is read once, with the group's access epoch; each owner's
 * tenant is then searched over its assigned chats only, at most
 * `concurrency` at once, each under `tenantTimeoutMs` and all inside the
 * caller's deadline. A slow or failed owner is logged and counted in
 * coverage, never a refusal. If the access epoch moved while the search ran
 * (an assignment, a membership or an entitlement changed), every hit is
 * dropped and the answer is `access_changed`, so no hit outlives the access
 * that authorized it.
 */
export async function searchGroupMemories(
  context: r<GroupSearchContext>,
  search: r<GroupSearch>,
): Promise<GroupSearchResult> {
  const counts = [
    search.k,
    context.policy.concurrency,
    context.policy.tenantTimeoutMs,
  ];
  if (!counts.every((count) => Number.isSafeInteger(count) && count > 0))
    throw new RangeError("Group search counts must be positive safe integers");
  search.deadline.throwIfAborted();
  const eligibility = await context.eligibility.eligible(
    search.groupId,
    search.actor,
  );
  if (eligibility === null) return { kind: "not_authorized" };
  const outcomes = await fanOut(context, search, eligibility.owners);
  const skipped = outcomes.filter((outcome) => outcome.kind === "skipped");
  if (skipped.length > 0)
    context.logger.warn("memory.group_search_cut", {
      groupId: search.groupId,
      count: skipped.length,
    });
  if (eligibility.owners.length > 0) {
    const current = await context.eligibility.accessEpoch(
      search.groupId,
      search.actor,
    );
    if (current !== eligibility.accessEpoch) return { kind: "access_changed" };
  }
  return {
    kind: "found",
    accessEpoch: eligibility.accessEpoch,
    ...merged(eligibility.owners, outcomes, search.k),
  };
}
