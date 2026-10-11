import { EMBEDDING_DIMS } from "../../limits";

export const retrievalStatements: readonly string[] = [
  `CREATE TABLE memory_vectors (
    memory_id TEXT PRIMARY KEY NOT NULL REFERENCES memories(id),
    model TEXT NOT NULL,
    dims INTEGER NOT NULL CHECK (dims = ${EMBEDDING_DIMS}),
    embedding F32_BLOB(${EMBEDDING_DIMS}) NOT NULL
  )`,
  `CREATE INDEX memory_vectors_ann ON memory_vectors(
    libsql_vector_idx(embedding, 'compress_neighbors=float8', 'max_neighbors=32')
  )`,
  `CREATE VIRTUAL TABLE memory_fts USING fts5(
    memory_id UNINDEXED, content, tokenize = 'unicode61 remove_diacritics 2'
  )`,
];
