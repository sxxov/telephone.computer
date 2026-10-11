import { sql } from "kysely";

export const suggestionsStatements = [
  sql`CREATE TABLE suggestion_cache (
    id TEXT NOT NULL PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    target_key TEXT NOT NULL,
    model_rev TEXT NOT NULL,
    prompt_rev TEXT NOT NULL,
    access_epoch INTEGER NOT NULL,
    options TEXT NOT NULL CHECK (json_valid(options) AND json_type(options) = 'array'),
    coverage TEXT NOT NULL CHECK (json_valid(coverage) AND json_type(coverage) = 'object'),
    created_at INTEGER NOT NULL,
    generation TEXT NOT NULL
  )`,
  sql`CREATE UNIQUE INDEX suggestion_cache_target_unique
    ON suggestion_cache (group_id, target_key, model_rev, prompt_rev)`,
  sql`CREATE TABLE invalidated_memories (
    owner_tenant_id TEXT NOT NULL,
    memory_id TEXT NOT NULL,
    invalidated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_tenant_id, memory_id)
  )`,
  sql`CREATE TABLE suggestion_dependencies (
    suggestion_id TEXT NOT NULL REFERENCES suggestion_cache (id) ON DELETE CASCADE,
    owner_tenant_id TEXT NOT NULL,
    chat_key TEXT NOT NULL,
    memory_id TEXT NOT NULL,
    PRIMARY KEY (suggestion_id, owner_tenant_id, memory_id)
  )`,
  sql`CREATE INDEX suggestion_dependencies_memory
    ON suggestion_dependencies (owner_tenant_id, memory_id)`,
  sql`CREATE INDEX suggestion_dependencies_chat
    ON suggestion_dependencies (owner_tenant_id, chat_key)`,
];
