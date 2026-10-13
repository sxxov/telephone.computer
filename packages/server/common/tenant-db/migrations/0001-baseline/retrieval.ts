/** Vectors and full-text search; `dims` is the embedding width (`EMBEDDING_DIMS` in production). */
export function retrievalStatements(dims: number): readonly string[] {
  if (!Number.isSafeInteger(dims) || dims < 1)
    throw new RangeError("Embedding width must be a positive integer");
  return [
    `CREATE TABLE memory_vectors (
    memory_id TEXT PRIMARY KEY NOT NULL REFERENCES memories(id),
    model TEXT NOT NULL,
    dims INTEGER NOT NULL CHECK (dims = ${dims}),
    embedding F32_BLOB(${dims}) NOT NULL
  )`,
    `CREATE INDEX memory_vectors_ann ON memory_vectors(
    libsql_vector_idx(embedding, 'compress_neighbors=float8', 'max_neighbors=32')
  )`,
    `CREATE VIRTUAL TABLE memory_fts USING fts5(
    memory_id UNINDEXED, content, tokenize = 'unicode61 remove_diacritics 2'
  )`,
  ];
}
