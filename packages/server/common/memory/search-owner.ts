import type { TenantSchema } from "@server/common/tenant-db/schema";
import { sql, type Kysely } from "kysely";

/** One owner search: the chats to search and the query embedding. */
export type OwnerSearch = {
  /** The owner's chats whose active memories are searched; no other chat is read. */
  chatKeys: readonly string[];
  /** The query embedding as `F32_BLOB` bytes (`vectorBytes`). */
  vector: Uint8Array;
  /** The model the vector comes from; memories indexed with another model are not compared. */
  model: string;
  k: number;
};
/** The caller's limits (target §12: libraries take them as parameters). */
export type OwnerSearchPolicy = {
  /** At most this many active memories in the chats: rank them all exactly. */
  exactMaxRows: number;
  /** Above it: rank `k × overfetch` approximate neighbours, then filter to the chats. */
  overfetch: number;
};
type OwnerMemoryCitation = {
  sourceMessageId: string;
  revision: string;
  sentAt: string;
};
/** A memory's current calendar entry: not replaced by a later entry, not a cancellation. */
export type CalendarHead =
  | { id: string; kind: "date"; fromDate: string; toDate: string }
  | {
      id: string;
      kind: "instant" | "range";
      fromAt: string;
      toAt: string;
      timeZone: string;
    };
type OwnerMemoryHit = {
  id: string;
  chatKey: string;
  content: string;
  speakerRef: string | null;
  subjectRef: string | null;
  sourceStartAt: string;
  sourceEndAt: string;
  /** Cosine similarity to the query, in [-1, 1]. */
  score: number;
  citations: OwnerMemoryCitation[];
  calendar: CalendarHead[];
};
/**
 * How much of the chats the ranking saw: `exact` compared every active,
 * indexed memory; `approximate` ranked the in-scope share of the nearest
 * neighbours. `candidates` is the number of memories ranked.
 */
type OwnerSearchCoverage = {
  method: "exact" | "approximate";
  candidates: number;
};
export type OwnerSearchResult = {
  hits: OwnerMemoryHit[];
  coverage: OwnerSearchCoverage;
};

type Row = {
  method: "exact" | "approximate";
  candidates: number;
  memory_id: string | null;
  distance: number | null;
  chat_key: string | null;
  content: string | null;
  speaker_ref: string | null;
  subject_ref: string | null;
  source_start_at: string | null;
  source_end_at: string | null;
  citations: string;
  calendar: string;
};

function checked(search: r<OwnerSearch>, policy: r<OwnerSearchPolicy>) {
  const counts = [search.k, policy.overfetch, policy.exactMaxRows];
  if (!counts.every(Number.isSafeInteger))
    throw new RangeError("Owner search counts must be safe integers");
  if (search.k < 1 || policy.overfetch < 1 || policy.exactMaxRows < 0)
    throw new RangeError("Owner search counts are out of range");
}

function citationsOf(json: string): OwnerMemoryCitation[] {
  // The statement builds this array itself: [source message id, revision, sent at], oldest first.
  const rows = JSON.parse(json) as [string, string, string][];
  return rows.map(([sourceMessageId, revision, sentAt]) => ({
    sourceMessageId,
    revision,
    sentAt,
  }));
}

type HeadRow = [
  id: string,
  kind: CalendarHead["kind"],
  fromDate: string | null,
  toDate: string | null,
  fromAt: string | null,
  toAt: string | null,
  timeZone: string | null,
];

function calendarOf(json: string): CalendarHead[] {
  // The statement builds this array itself; the table's CHECKs fix which fields each kind has.
  const rows = JSON.parse(json) as HeadRow[];
  return rows.map(([id, kind, fromDate, toDate, fromAt, toAt, timeZone]) =>
    kind === "date"
      ? { id, kind, fromDate: fromDate!, toDate: toDate! }
      : { id, kind, fromAt: fromAt!, toAt: toAt!, timeZone: timeZone! },
  );
}

function hitOf(row: r<Row>): OwnerMemoryHit | undefined {
  if (row.memory_id === null) return undefined;
  return {
    id: row.memory_id,
    chatKey: row.chat_key!,
    content: row.content!,
    speakerRef: row.speaker_ref,
    subjectRef: row.subject_ref,
    sourceStartAt: row.source_start_at!,
    sourceEndAt: row.source_end_at!,
    score: 1 - row.distance!,
    citations: citationsOf(row.citations),
    calendar: calendarOf(row.calendar),
  };
}

/**
 * The top `k` active memories of the owner's chats nearest to the query
 * vector, with their citations and current calendar entries, in one
 * statement (target §6.2). When the chats hold at most `exactMaxRows` active
 * memories, every one of them is ranked by exact cosine distance; otherwise
 * `vector_top_k` supplies `k × overfetch` neighbours from the tenant's index,
 * which are re-ranked exactly after keeping only the chats' active memories. Superseded and
 * invalidated memories are absent from `memory_active`, so they never appear.
 *
 * Text search (P3-05b) adds a full-text candidate set beside `candidates`
 * and fuses the two rankings; this statement is the vector side of it.
 */
export async function searchOwnerMemories(
  db: Kysely<TenantSchema>,
  search: r<OwnerSearch>,
  policy: r<OwnerSearchPolicy>,
): Promise<OwnerSearchResult> {
  checked(search, policy);
  // libSQL binds the bytes as a BLOB without writing them.
  const vector = search.vector as Uint8Array;
  const chats = JSON.stringify(search.chatKeys);
  const max = policy.exactMaxRows;
  // Constant WHERE terms run once before their loop, so only one branch scans.
  const result = await sql<Row>`WITH
    scope AS (
      SELECT memory.id AS memory_id FROM memories AS memory
      JOIN memory_active AS active ON active.memory_id = memory.id
      WHERE memory.chat_key IN (SELECT value FROM json_each(${chats}))
    ),
    small AS (
      SELECT COUNT(*) <= ${max} AS yes
      FROM (SELECT 1 FROM scope LIMIT ${max + 1})
    ),
    candidates AS MATERIALIZED (
      SELECT vector.memory_id,
        vector_distance_cos(vector.embedding, ${vector}) AS distance
      FROM scope
      JOIN memory_vectors AS vector ON vector.memory_id = scope.memory_id
      WHERE (SELECT yes FROM small) AND vector.model = ${search.model}
      UNION ALL
      SELECT vector.memory_id,
        vector_distance_cos(vector.embedding, ${vector}) AS distance
      FROM vector_top_k('memory_vectors_ann', ${vector}, ${search.k * policy.overfetch}) AS hit
      JOIN memory_vectors AS vector ON vector.rowid = hit.id
      JOIN memory_active AS active ON active.memory_id = vector.memory_id
      JOIN memories AS memory ON memory.id = vector.memory_id
      WHERE NOT (SELECT yes FROM small) AND vector.model = ${search.model}
        AND memory.chat_key IN (SELECT value FROM json_each(${chats}))
    ),
    top AS (
      SELECT memory_id, distance FROM candidates
      ORDER BY distance, memory_id LIMIT ${search.k}
    )
    SELECT
      CASE WHEN (SELECT yes FROM small) THEN 'exact' ELSE 'approximate' END AS method,
      (SELECT COUNT(*) FROM candidates) AS candidates,
      top.memory_id, top.distance, memory.chat_key, memory.content,
      memory.speaker_ref, memory.subject_ref,
      memory.source_start_at, memory.source_end_at,
      (SELECT json_group_array(json_array(
          source.source_message_id, source.revision, source.sent_at)
          ORDER BY source.sent_at, source.source_message_id, source.revision)
        FROM memory_citations AS citation
        JOIN source_messages AS source ON source.id = citation.source_ref_id
        WHERE citation.memory_id = top.memory_id) AS citations,
      (SELECT json_group_array(json_array(entry.id, entry.kind, entry.from_date,
          entry.to_date, entry.from_at, entry.to_at, entry.time_zone) ORDER BY entry.id)
        FROM calendar_entries AS entry
        WHERE entry.memory_id = top.memory_id AND entry.kind <> 'cancel'
          AND NOT EXISTS (SELECT 1 FROM calendar_entries AS next
            WHERE next.previous_entry_id = entry.id)) AS calendar
    FROM (SELECT 1) AS coverage
    LEFT JOIN top ON 1
    LEFT JOIN memories AS memory ON memory.id = top.memory_id
    ORDER BY top.distance, top.memory_id`.execute(db);
  const first = result.rows[0];
  if (first === undefined) throw new TypeError("Owner search returns a row");
  return {
    hits: result.rows.flatMap((row) => hitOf(row) ?? []),
    coverage: { method: first.method, candidates: Number(first.candidates) },
  };
}
