import type { Client } from "@libsql/client";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import type { CompiledQuery, Insertable, Kysely } from "kysely";

export function sourceRow(
  id = "source-1",
): Insertable<TenantSchema["source_messages"]> {
  return {
    id,
    chat_key: "chat-1",
    source_message_id: id,
    revision: "1",
    sent_at: "2026-10-11T00:00:00Z",
    sender_ref: "speaker-1",
    status: "present",
    content_digest: "a".repeat(64),
  };
}

export function memoryRow(
  id = "memory-1",
): Insertable<TenantSchema["memories"]> {
  return {
    id,
    chat_key: "chat-1",
    content: "Meeting arrangements",
    subject_ref: null,
    speaker_ref: null,
    source_start_at: "2026-10-11T00:00:00Z",
    source_end_at: "2026-10-12T00:00:00Z",
    extraction_key: "extract-1",
    model_rev: "model-1",
    prompt_rev: "prompt-1",
    created_at: 1000,
  };
}

export function calendarRow(
  changes: r<Partial<Insertable<TenantSchema["calendar_entries"]>>> = {},
): Insertable<TenantSchema["calendar_entries"]> {
  return {
    id: "calendar-1",
    memory_id: "memory-1",
    previous_entry_id: null,
    chat_key: "chat-1",
    recorded_at: 1000,
    kind: "date",
    from_at: null,
    to_at: null,
    from_date: "2026-10-12",
    to_date: "2026-10-13",
    time_zone: null,
    time_zone_source_ref_id: null,
    ...changes,
  };
}

export function tenantBatch(
  client: Client,
  queries: r<readonly CompiledQuery[]>,
) {
  const statements = queries.map((query) => ({
    sql: query.sql,
    args: query.parameters,
  }));
  // libSQL consumes the readonly Kysely parameter arrays without mutating them.
  return client.batch(statements as Parameters<Client["batch"]>[0], "write");
}

export function seedTenantHistory(db: Kysely<TenantSchema>, client: Client) {
  return tenantBatch(client, [
    db.insertInto("source_messages").values(sourceRow()).compile(),
    db
      .insertInto("memories")
      .values([memoryRow(), memoryRow("memory-2")])
      .compile(),
    db
      .insertInto("memory_citations")
      .values([
        { memory_id: "memory-1", source_ref_id: "source-1" },
        { memory_id: "memory-2", source_ref_id: "source-1" },
      ])
      .compile(),
  ]);
}
