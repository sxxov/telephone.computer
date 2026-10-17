import { SUGGESTION_SOURCES_SHOWN } from "@common/contracts/limits";
import { sql, type CompiledQuery } from "kysely";
import type { ControlDb } from "../client";
import { scope as memberScope } from "./eligibility";
import {
  assignedChats,
  canonicalOf,
  latestWatermark,
} from "./replyable-targets";

type SuggestionDependency = {
  ownerTenantId: string;
  chatKey: string;
  memoryId: string;
};
export type CachedSuggestion = {
  /** The row id if this write creates the row; an upsert keeps the existing id. */
  id: string;
  groupId: string;
  targetKey: string;
  modelRev: string;
  promptRev: string;
  accessEpoch: number;
  /** JSON array of `{ text }`, in the model's order. */
  options: string;
  /** JSON object: the group search's coverage. */
  coverage: string;
  createdAt: number;
  /** The producing job's id (UUIDv7); a later job's options win. */
  generation: string;
  dependencies: readonly SuggestionDependency[];
};

function rowOf(suggestion: r<CachedSuggestion>) {
  return sql`group_id = ${suggestion.groupId} AND target_key = ${suggestion.targetKey}
    AND model_rev = ${suggestion.modelRev} AND prompt_rev = ${suggestion.promptRev}
    AND generation = ${suggestion.generation}`;
}

function noneInvalidated(dependencies: readonly r<SuggestionDependency>[]) {
  if (dependencies.length === 0) return sql`1`;
  const pairs = sql.join(
    dependencies.map(
      (dependency) =>
        sql`(${dependency.ownerTenantId}, ${dependency.memoryId})`,
    ),
  );
  return sql`NOT EXISTS (SELECT 1 FROM invalidated_memories
    WHERE (owner_tenant_id, memory_id) IN (VALUES ${pairs}))`;
}

/**
 * Writes one target's options for a commit's control batch (target §4.2,
 * §5.5): only while the group's `access_epoch` is the one the search was
 * authorized under and no memory they depend on has been invalidated since;
 * a newer generation is never overwritten. Its dependencies are replaced
 * only when this generation holds the row.
 */
export function cacheSuggestion(
  control: ControlDb,
  suggestion: r<CachedSuggestion>,
): CompiledQuery[] {
  const upsert = sql`INSERT INTO suggestion_cache (id, group_id, target_key, model_rev,
      prompt_rev, access_epoch, options, coverage, created_at, generation)
    SELECT ${suggestion.id}, ${suggestion.groupId}, ${suggestion.targetKey},
      ${suggestion.modelRev}, ${suggestion.promptRev}, ${suggestion.accessEpoch},
      ${suggestion.options}, ${suggestion.coverage}, ${suggestion.createdAt},
      ${suggestion.generation}
    WHERE (SELECT access_epoch FROM groups WHERE id = ${suggestion.groupId}) = ${suggestion.accessEpoch}
      AND ${noneInvalidated(suggestion.dependencies)}
    ON CONFLICT (group_id, target_key, model_rev, prompt_rev) DO UPDATE SET
      access_epoch = excluded.access_epoch, options = excluded.options,
      coverage = excluded.coverage, created_at = excluded.created_at,
      generation = excluded.generation
    WHERE excluded.generation > suggestion_cache.generation`;
  const clear = sql`DELETE FROM suggestion_dependencies WHERE suggestion_id IN
    (SELECT id FROM suggestion_cache WHERE ${rowOf(suggestion)})`;
  const statements = [upsert.compile(control.db), clear.compile(control.db)];
  if (suggestion.dependencies.length === 0) return statements;
  const values = sql.join(
    suggestion.dependencies.map(
      (dependency) =>
        sql`(${dependency.ownerTenantId}, ${dependency.chatKey}, ${dependency.memoryId})`,
    ),
  );
  const insert = sql`INSERT INTO suggestion_dependencies (suggestion_id, owner_tenant_id,
      chat_key, memory_id)
    SELECT cache.id, dependency.column1, dependency.column2, dependency.column3
    FROM suggestion_cache AS cache, (VALUES ${values}) AS dependency
    WHERE cache.group_id = ${suggestion.groupId}
      AND cache.target_key = ${suggestion.targetKey}
      AND cache.model_rev = ${suggestion.modelRev}
      AND cache.prompt_rev = ${suggestion.promptRev}
      AND cache.generation = ${suggestion.generation}
    ON CONFLICT DO NOTHING`;
  return [...statements, insert.compile(control.db)];
}

/**
 * Releases a finished `suggest` job's idempotency key in the batch that
 * completes it: the key makes concurrent misses share one job (S10), and once
 * its options are cached a later miss (the row was invalidated) needs a new
 * job for the same (group, target, epoch, revisions).
 */
export function releaseSuggestKey(
  control: ControlDb,
  jobId: string,
): CompiledQuery {
  return sql`UPDATE jobs SET idempotency_key = idempotency_key || ':' || id
    WHERE id = ${jobId} AND kind = 'suggest'`.compile(control.db);
}

/** The `suggest` job holding `idempotencyKey` while it is queued or running, if any. */
export async function inflightSuggestJob(
  control: ControlDb,
  idempotencyKey: string,
): Promise<string | null> {
  const row = await control.db
    .selectFrom("jobs")
    .select("id")
    .where("idempotency_key", "=", idempotencyKey)
    .where("kind", "=", "suggest")
    .where("state", "in", ["queued", "leased"])
    .executeTakeFirst();
  return row?.id ?? null;
}

/**
 * Deletes up to `limit` invalidation markers written before `before`: a job
 * that searched before a marker was written has lost its lease by then
 * (twice the longest lease), so the marker can no longer stop a stale write.
 */
export async function sweepInvalidatedMemories(
  control: ControlDb,
  sweep: r<{ before: number; limit: number }>,
  signal: AbortSignal,
): Promise<number> {
  const result = await control.withWriteRetry(
    () =>
      control.run(
        sql`DELETE FROM invalidated_memories WHERE rowid IN (
          SELECT rowid FROM invalidated_memories WHERE invalidated_at < ${sweep.before}
          ORDER BY invalidated_at LIMIT ${sweep.limit})`,
      ),
    signal,
  );
  return result.rowsAffected;
}

type ReadInput = {
  groupId: string;
  actor: string;
  targetKey: string;
  /** The caller's chat where the target shows (its display location, C45). */
  chatKey: string;
  modelRev: string;
  promptRev: string;
  /** The message's time and local sequence, for a target without a replyable flag. */
  sentAt?: number;
  sequence?: number;
};
type ReadRow = {
  access_epoch: number;
  display_canonical: string | null;
  target_canonical: string | null;
  source_message_id: string | null;
  assigned: number;
  processed_through_at: number | null;
  history_pending: number;
  registered: number;
  options: string | null;
  coverage: string | null;
  created_at: number | null;
  cached_epoch: number | null;
  source_total: number | null;
  source_items: string | null;
};
/** The memories a cached suggestion was generated from: how many, and the first few. */
type SuggestionSources = {
  total: number;
  memories: { ownerId: string; memoryId: string }[];
};
/** What one read found; `miss` is a flagged target without a current entry. */
export type SuggestionRead =
  | {
      kind: "ready";
      options: string;
      coverage: string;
      createdAt: number;
      sources: SuggestionSources;
    }
  | {
      kind: "miss";
      accessEpoch: number;
      sourceMessageId: string;
      /** Whether the caller registered the chat it reads from, so its device can stream it. */
      registered: boolean;
    }
  | { kind: "not_replyable" | "not_processed" | "not_authorized" };

/**
 * Whether a history run of the canonical chat's assigned registrations, or of
 * the caller's own chat, still has a window waiting: the time watermark can
 * pass history not yet classified (P2-06), since live windows go first. The
 * caller's local sequence narrows its own runs to the window holding it.
 */
function historyPending(input: r<ReadInput>) {
  const sequence = input.sequence ?? null;
  return sql<number>`EXISTS (SELECT 1 FROM (
      SELECT owner, chat_key FROM owners
      UNION SELECT ${input.actor}, ${input.chatKey}) AS chat
    JOIN history_runs AS run ON run.tenant_id = chat.owner
      AND run.chat_key = chat.chat_key AND run.state IN ('active', 'paused')
    JOIN history_run_windows AS pending ON pending.history_run_id = run.id
      AND pending.state = 'pending'
    WHERE ${sequence} IS NULL OR chat.owner <> ${input.actor}
      OR chat.chat_key <> ${input.chatKey}
      OR ${sequence} BETWEEN pending.from_seq AND pending.through_seq)`;
}

function sourcesOf(row: r<ReadRow>): SuggestionSources {
  return {
    total: row.source_total ?? 0,
    memories:
      row.source_items === null
        ? []
        : (JSON.parse(row.source_items) as SuggestionSources["memories"]),
  };
}

function decide(
  row: r<ReadRow> | undefined,
  input: r<ReadInput>,
): SuggestionRead {
  if (
    row === undefined ||
    row.display_canonical === null ||
    row.assigned !== 1 ||
    // The target belongs to another chat than the one it is shown in.
    (row.target_canonical !== null &&
      row.target_canonical !== row.display_canonical)
  )
    return { kind: "not_authorized" };
  if (
    row.options !== null &&
    row.coverage !== null &&
    row.created_at !== null &&
    row.cached_epoch === row.access_epoch
  )
    return {
      kind: "ready",
      options: row.options,
      coverage: row.coverage,
      createdAt: row.created_at,
      sources: sourcesOf(row),
    };
  if (row.source_message_id !== null)
    return {
      kind: "miss",
      accessEpoch: row.access_epoch,
      sourceMessageId: row.source_message_id,
      registered: row.registered === 1,
    };
  const covered =
    input.sentAt !== undefined &&
    row.processed_through_at !== null &&
    input.sentAt <= row.processed_through_at &&
    row.history_pending !== 1;
  return { kind: covered ? "not_replyable" : "not_processed" };
}

/**
 * Reads a group's options for one target in one statement (target §4.2, C45):
 * the caller is a member of the active, entitled group and the target's
 * canonical chat is assigned to it by a member; the entry counts only under
 * the group's current access epoch and the caller's revisions. Without one, a
 * flagged target is a miss; an unflagged one is not replyable once the
 * watermark passed its time and no history window of its chat waits, and not
 * processed otherwise. No tenant DB is opened.
 */
export async function readSuggestion(
  control: ControlDb,
  input: r<ReadInput>,
): Promise<SuggestionRead> {
  const display = sql<string | null>`(SELECT canonical FROM display)`;
  const result = await sql<ReadRow>`WITH
    scope AS (${memberScope(input.groupId, input.actor)}),
    display AS (SELECT ${canonicalOf(input.chatKey)} AS canonical),
    owners AS (${assignedChats(input.groupId, display)})
    SELECT scope.access_epoch, display.canonical AS display_canonical,
      target.canonical_chat_id AS target_canonical, target.source_message_id,
      EXISTS (SELECT 1 FROM owners) AS assigned,
      ${latestWatermark("owners")} AS processed_through_at,
      ${historyPending(input)} AS history_pending,
      EXISTS (SELECT 1 FROM chats WHERE owner_tenant_id = ${input.actor}
        AND chat_key = ${input.chatKey}) AS registered,
      cache.options, cache.coverage, cache.created_at,
      cache.access_epoch AS cached_epoch,
      (SELECT COUNT(*) FROM suggestion_dependencies AS dependency
        WHERE dependency.suggestion_id = cache.id) AS source_total,
      (SELECT json_group_array(json_object('ownerId', picked.owner_tenant_id,
          'memoryId', picked.memory_id))
        FROM (SELECT owner_tenant_id, memory_id FROM suggestion_dependencies
          WHERE suggestion_id = cache.id ORDER BY owner_tenant_id, memory_id
          LIMIT ${SUGGESTION_SOURCES_SHOWN}) AS picked) AS source_items
    FROM scope CROSS JOIN display
    LEFT JOIN replyable_targets AS target ON target.target_key = ${input.targetKey}
    LEFT JOIN suggestion_cache AS cache ON cache.group_id = ${input.groupId}
      AND cache.target_key = ${input.targetKey}
      AND cache.model_rev = ${input.modelRev}
      AND cache.prompt_rev = ${input.promptRev}`.execute(control.db);
  return decide(result.rows[0], input);
}
