import { sql, type Kysely } from "kysely";
import type { TenantSchema } from "../schema";

export type SourceMemories = {
  /** How many active memories cite the message, however many ids are listed. */
  count: number;
  /** At most `idsPerSource` of their ids, in id order. */
  memoryIds: string[];
};

export type SourcesQuery = {
  /** The chats the memories belong to; no other chat is read. */
  chatKeys: readonly string[];
  sourceMessageIds: readonly string[];
  idsPerSource: number;
};

/**
 * The active memories citing each message, in one statement: only ids and
 * counts leave the tenant, never text. A message is cited through any of its
 * revisions, but an edit or delete invalidates the memories citing older
 * ones, so an active memory cites the message as it is now. A message no
 * active memory cites has no entry.
 */
export async function memoriesBySources(
  db: Kysely<TenantSchema>,
  query: r<SourcesQuery>,
): Promise<Map<string, SourceMemories>> {
  if (query.chatKeys.length === 0 || query.sourceMessageIds.length === 0)
    return new Map();
  const result = await sql<{
    ref: string;
    memory_id: string;
    total: number;
  }>`WITH hits AS (
      SELECT DISTINCT source.source_message_id AS ref, citation.memory_id
      FROM json_each(${JSON.stringify(query.sourceMessageIds)}) AS wanted
      JOIN source_messages AS source ON source.source_message_id = wanted.value
        AND source.chat_key IN (SELECT value FROM json_each(${JSON.stringify(query.chatKeys)}))
      JOIN memory_citations AS citation ON citation.source_ref_id = source.id
      JOIN memory_active AS active ON active.memory_id = citation.memory_id
    ), ranked AS (
      SELECT ref, memory_id,
        row_number() OVER (PARTITION BY ref ORDER BY memory_id) AS position,
        count(*) OVER (PARTITION BY ref) AS total
      FROM hits
    )
    SELECT ref, memory_id, total FROM ranked
    WHERE position <= ${query.idsPerSource} ORDER BY ref, position`.execute(db);
  const found = new Map<string, SourceMemories>();
  for (const row of result.rows) {
    const entry = found.get(row.ref) ?? {
      count: Number(row.total),
      memoryIds: [],
    };
    entry.memoryIds.push(row.memory_id);
    found.set(row.ref, entry);
  }
  return found;
}
