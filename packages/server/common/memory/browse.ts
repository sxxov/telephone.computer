import type { TenantSchema } from "@server/common/tenant-db/schema";
import { sql, type Kysely } from "kysely";

// Memory browsing (C17, C31, C33): one page of chats' memories, newest first
// by when their evidence was sent, with each memory's history. Memories are
// immutable, so a memory's status comes from its supersession and
// invalidation rows, not from the rebuildable active projection.

/** A memory's place in the order: newest evidence first, then newest commit, then id. */
export type MemoryPosition = {
  sourceStartAt: string;
  /** When the memory was committed (`memories.created_at`), in epoch milliseconds. */
  recordedAt: number;
  id: string;
};
export type MemoryPageRequest = {
  /** The chats whose memories the page lists; no other chat is read. */
  chatKeys: readonly string[];
  /** The page starts after this memory; the first page has none. */
  after?: MemoryPosition;
  limit: number;
};
type InvalidationReason = "source_deleted" | "source_edited" | "user_deleted";
type BrowsedCitation = {
  sourceMessageId: string;
  revision: string;
  sentAt: string;
};
export type BrowsedMemory = MemoryPosition & {
  chatKey: string;
  content: string;
  speakerRef: string | null;
  subjectRef: string | null;
  sourceEndAt: string;
  /**
   * `invalidated` when any invalidation names the memory (it may also have
   * been superseded), else `superseded` when a later memory replaced it,
   * else `active`.
   */
  status: "active" | "superseded" | "invalidated";
  /** The memories that replaced it, in id order. */
  supersededBy: string[];
  /** Why it was invalidated, each reason once. */
  reasons: InvalidationReason[];
  /** Its cited source messages, oldest first. */
  citations: BrowsedCitation[];
};
export type MemoryPage = {
  items: BrowsedMemory[];
  /** Where the next page starts, or null after the last memory. */
  next: MemoryPosition | null;
};

type Row = {
  id: string;
  chat_key: string;
  content: string;
  speaker_ref: string | null;
  subject_ref: string | null;
  source_start_at: string;
  source_end_at: string;
  created_at: number;
  superseded_by: string;
  reasons: string;
  citations: string;
};

function chatFilter(chatKeys: readonly string[]) {
  // One chat walks `memories_source_order` in order, so a page reads only its own rows.
  return chatKeys.length === 1
    ? sql`chat_key = ${chatKeys[0]!}`
    : sql`chat_key IN (SELECT value FROM json_each(${JSON.stringify(chatKeys)}))`;
}

function afterFilter(after: r<MemoryPosition> | undefined) {
  return after === undefined
    ? sql``
    : sql`AND (source_start_at, created_at, id) < (${after.sourceStartAt}, ${after.recordedAt}, ${after.id})`;
}

function memoryOf(row: r<Row>): BrowsedMemory {
  // The statement builds these arrays itself.
  const supersededBy = JSON.parse(row.superseded_by) as string[];
  const reasons = JSON.parse(row.reasons) as InvalidationReason[];
  const citations = JSON.parse(row.citations) as [string, string, string][];
  return {
    id: row.id,
    chatKey: row.chat_key,
    content: row.content,
    speakerRef: row.speaker_ref,
    subjectRef: row.subject_ref,
    sourceStartAt: row.source_start_at,
    sourceEndAt: row.source_end_at,
    recordedAt: Number(row.created_at),
    status:
      reasons.length > 0
        ? "invalidated"
        : supersededBy.length > 0
          ? "superseded"
          : "active",
    supersededBy,
    reasons,
    citations: citations.map(([sourceMessageId, revision, sentAt]) => ({
      sourceMessageId,
      revision,
      sentAt,
    })),
  };
}

/**
 * One page of the chats' memories, newest first, in one statement: at most
 * `limit` memories after `after`, each with its status, its replacements, its
 * invalidation reasons and its citations. Superseded and invalidated
 * memories stay in the list (C31): history is never hidden from its readers.
 */
export async function memoryPage(
  db: Kysely<TenantSchema>,
  request: r<MemoryPageRequest>,
): Promise<MemoryPage> {
  if (!Number.isSafeInteger(request.limit) || request.limit < 1)
    throw new RangeError("A memory page holds at least one memory");
  if (request.chatKeys.length === 0) return { items: [], next: null };
  const result = await sql<Row>`WITH page AS (
      SELECT id, chat_key, content, speaker_ref, subject_ref,
        source_start_at, source_end_at, created_at
      FROM memories
      WHERE ${chatFilter(request.chatKeys)} ${afterFilter(request.after)}
      ORDER BY source_start_at DESC, created_at DESC, id DESC
      LIMIT ${request.limit + 1}
    )
    SELECT page.*,
      (SELECT json_group_array(link.new_memory_id ORDER BY link.new_memory_id)
        FROM memory_supersessions AS link
        WHERE link.old_memory_id = page.id) AS superseded_by,
      (SELECT json_group_array(reason ORDER BY reason) FROM (
        SELECT DISTINCT reason FROM memory_invalidations
        WHERE memory_id = page.id)) AS reasons,
      (SELECT json_group_array(json_array(
          source.source_message_id, source.revision, source.sent_at)
          ORDER BY source.sent_at, source.source_message_id, source.revision)
        FROM memory_citations AS citation
        JOIN source_messages AS source ON source.id = citation.source_ref_id
        WHERE citation.memory_id = page.id) AS citations
    FROM page
    ORDER BY source_start_at DESC, created_at DESC, id DESC`.execute(db);
  const items = result.rows.map(memoryOf);
  const more = items.length > request.limit;
  if (more) items.pop();
  const last = items.at(-1);
  return {
    items,
    next:
      more && last !== undefined
        ? {
            sourceStartAt: last.sourceStartAt,
            recordedAt: last.recordedAt,
            id: last.id,
          }
        : null,
  };
}
