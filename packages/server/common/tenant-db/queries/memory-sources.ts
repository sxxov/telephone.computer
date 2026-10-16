import { sql, type Kysely } from "kysely";
import type { TenantSchema } from "../schema";

/** An active memory citing a message, with the chat it belongs to. */
export type SourceMemory = { id: string; text: string; chatKey: string };

export type SourceMemories = {
  /** How many active memories cite the message, however many are listed. */
  count: number;
  /** At most `memoriesPerSource` of them, in id order. */
  memories: SourceMemory[];
};

export type SourcesQuery = {
  /** The chats the memories belong to; no other chat is read. */
  chatKeys: readonly string[];
  sourceMessageIds: readonly string[];
  memoriesPerSource: number;
};

/**
 * The active memories citing each message, in one statement: the count of
 * them and the first few with their text, never a message's own text. A
 * message is cited through any of its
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
    chat_key: string;
    content: string;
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
    SELECT ranked.ref, ranked.memory_id, ranked.total, memory.chat_key, memory.content
    FROM ranked JOIN memories AS memory ON memory.id = ranked.memory_id
    WHERE ranked.position <= ${query.memoriesPerSource}
    ORDER BY ranked.ref, ranked.position`.execute(db);
  const found = new Map<string, SourceMemories>();
  for (const row of result.rows) {
    const entry = found.get(row.ref) ?? {
      count: Number(row.total),
      memories: [],
    };
    entry.memories.push({
      id: row.memory_id,
      text: row.content,
      chatKey: row.chat_key,
    });
    found.set(row.ref, entry);
  }
  return found;
}
