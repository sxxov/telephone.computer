import type { ColumnType } from "kysely";

export interface TenantSchema {
  source_messages: {
    id: string;
    chat_key: string;
    source_message_id: string;
    revision: string;
    sent_at: string;
    sender_ref: string;
    status: "present" | "edited" | "deleted";
    content_digest: string;
    /** The device's order of this revision (P2-13); null until an edit report names it. */
    revision_order: ColumnType<number | null, number | null | undefined>;
  };
  memories: {
    id: string;
    chat_key: string;
    content: string;
    subject_ref: string | null;
    speaker_ref: string | null;
    source_start_at: string;
    source_end_at: string;
    extraction_key: string;
    model_rev: string;
    prompt_rev: string;
    created_at: number;
  };
  memory_citations: {
    memory_id: string;
    source_ref_id: string;
  };
  memory_supersessions: {
    old_memory_id: string;
    new_memory_id: string;
  };
  memory_invalidations: {
    id: string;
    memory_id: string;
    source_ref_id: string;
    reason: "source_deleted" | "source_edited" | "user_deleted";
    invalidated_at: number;
  };
  memory_active: {
    memory_id: string;
  };
  calendar_entries: {
    id: string;
    memory_id: string;
    previous_entry_id: string | null;
    chat_key: string;
    recorded_at: number;
    kind: "date" | "instant" | "range" | "cancel";
    from_at: string | null;
    to_at: string | null;
    from_date: string | null;
    to_date: string | null;
    time_zone: string | null;
    time_zone_source_ref_id: string | null;
  };
  memory_vectors: {
    memory_id: string;
    model: string;
    dims: number;
    embedding: ColumnType<
      ArrayBuffer,
      ArrayBuffer | Uint8Array,
      ArrayBuffer | Uint8Array
    >;
  };
  /** Each memory's index text (`indexText`) and chat, under the full-text index's row id. */
  memory_fts_rows: {
    id: ColumnType<number, number | undefined, never>;
    memory_id: string;
    chat_key: string;
    body: string;
  };
  /** The FTS5 index over `memory_fts_rows` (external content); written by its insert trigger. */
  memory_fts: {
    rowid: number;
    chat_key: string;
    body: string;
  };
  processing_receipts: {
    extraction_key: string;
    result_digest: string;
    committed_at: number;
  };
  outbox: {
    id: string;
    kind: "memory_invalidated" | "memory_superseded";
    memory_id: string;
    chat_key: string;
    created_at: number;
  };
  write_fences: {
    chat_key: string;
    generation: number;
  };
  commit_guard: {
    chat_key: string;
    expected_generation: number;
  };
  schema_migrations: {
    version: number;
    min_supported: number;
    applied_at: number;
  };
}
