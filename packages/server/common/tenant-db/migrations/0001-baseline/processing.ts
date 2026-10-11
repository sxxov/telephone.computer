export const processingStatements: readonly string[] = [
  `CREATE TABLE processing_receipts (
    extraction_key TEXT PRIMARY KEY NOT NULL,
    result_digest TEXT NOT NULL
      CHECK (length(result_digest) = 64 AND result_digest NOT GLOB '*[^0-9a-f]*'),
    committed_at INTEGER NOT NULL
  )`,
  `CREATE TABLE outbox (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('memory_invalidated', 'memory_superseded')),
    memory_id TEXT NOT NULL REFERENCES memories(id),
    chat_key TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX outbox_created ON outbox(created_at, id)`,
  `CREATE TABLE write_fences (
    chat_key TEXT PRIMARY KEY NOT NULL,
    generation INTEGER NOT NULL CHECK (generation >= 0)
  )`,
  `CREATE TABLE commit_guard (
    chat_key TEXT PRIMARY KEY NOT NULL,
    expected_generation INTEGER NOT NULL CHECK (expected_generation >= 0)
  )`,
  `CREATE TRIGGER commit_guard_check BEFORE INSERT ON commit_guard
    WHEN NOT EXISTS (
      SELECT 1 FROM write_fences
      WHERE chat_key = NEW.chat_key AND generation = NEW.expected_generation
    )
    BEGIN SELECT RAISE(ABORT, 'tenant_write_fence_lost'); END`,
];
