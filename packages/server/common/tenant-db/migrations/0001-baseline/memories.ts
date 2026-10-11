export const memoryStatements: readonly string[] = [
  `CREATE TABLE memories (
    id TEXT PRIMARY KEY NOT NULL,
    chat_key TEXT NOT NULL,
    content TEXT NOT NULL,
    subject_ref TEXT,
    speaker_ref TEXT,
    source_start_at TEXT NOT NULL,
    source_end_at TEXT NOT NULL CHECK (source_start_at < source_end_at),
    extraction_key TEXT NOT NULL,
    model_rev TEXT NOT NULL,
    prompt_rev TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX memories_source_order
    ON memories(chat_key, source_start_at DESC, created_at DESC, id DESC)`,
  `CREATE INDEX memories_extraction ON memories(extraction_key, id)`,
  `CREATE TABLE memory_citations (
    memory_id TEXT NOT NULL REFERENCES memories(id),
    source_ref_id TEXT NOT NULL REFERENCES source_messages(id),
    PRIMARY KEY (memory_id, source_ref_id)
  )`,
  `CREATE INDEX memory_citations_source ON memory_citations(source_ref_id, memory_id)`,
  `CREATE TABLE memory_supersessions (
    old_memory_id TEXT NOT NULL REFERENCES memories(id),
    new_memory_id TEXT NOT NULL REFERENCES memories(id),
    PRIMARY KEY (old_memory_id, new_memory_id),
    CHECK (old_memory_id <> new_memory_id)
  )`,
  `CREATE TABLE memory_invalidations (
    id TEXT PRIMARY KEY NOT NULL,
    memory_id TEXT NOT NULL REFERENCES memories(id),
    source_ref_id TEXT NOT NULL REFERENCES source_messages(id),
    reason TEXT NOT NULL CHECK (reason IN ('source_deleted', 'source_edited')),
    invalidated_at INTEGER NOT NULL,
    UNIQUE (memory_id, source_ref_id, reason)
  )`,
  `CREATE TABLE memory_active (
    memory_id TEXT PRIMARY KEY NOT NULL REFERENCES memories(id)
  )`,
  `CREATE TRIGGER memories_immutable BEFORE UPDATE ON memories
    BEGIN SELECT RAISE(ABORT, 'tenant_memory_immutable'); END`,
  `CREATE TRIGGER memory_citations_immutable BEFORE UPDATE ON memory_citations
    BEGIN SELECT RAISE(ABORT, 'tenant_memory_citation_immutable'); END`,
  `CREATE TRIGGER memory_supersessions_immutable BEFORE UPDATE ON memory_supersessions
    BEGIN SELECT RAISE(ABORT, 'tenant_memory_supersession_immutable'); END`,
  `CREATE TRIGGER memory_invalidations_immutable BEFORE UPDATE ON memory_invalidations
    BEGIN SELECT RAISE(ABORT, 'tenant_memory_invalidation_immutable'); END`,
];
