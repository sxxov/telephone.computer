import { sql } from "kysely";

export const replyabilityStatements = [
  sql`CREATE TABLE replyable_targets (
    target_key TEXT NOT NULL PRIMARY KEY,
    network TEXT NOT NULL CHECK (network IN ('whatsapp', 'instagram', 'facebook_messenger')),
    canonical_chat_id TEXT NOT NULL,
    source_message_id TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    classified_at INTEGER NOT NULL
  )`,
  sql`CREATE TABLE chat_progress (
    tenant_id TEXT NOT NULL,
    chat_key TEXT NOT NULL,
    processed_through_seq INTEGER NOT NULL,
    processed_through_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, chat_key)
  )`,
];
