import { sql, type CompiledQuery } from "kysely";
import type { ControlDb } from "../client";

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
