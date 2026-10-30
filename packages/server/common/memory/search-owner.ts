import type { TenantSchema } from "@server/common/tenant-db/schema";
import {
  chatMatch,
  parseQuery,
  type SearchPlan,
} from "@server/common/tenant-db/search-text";
import { sql, type Kysely, type RawBuilder } from "kysely";
import { binaryOrder, oldestCitationFirst } from "./sql-order";

/** One owner search: the chats to search and the query embedding. */
export type OwnerSearch = {
  /**
   * The owner's chats whose active memories are searched; no other chat is
   * read. `"all"` searches every chat in the owner's own database: the
   * caller's search of everything they have.
   */
  chatKeys: readonly string[] | "all";
  /** The query embedding as `F32_BLOB` bytes (`vectorBytes`). */
  vector: Uint8Array;
  /** The model the vector comes from; memories indexed with another model are not compared. */
  model: string;
  k: number;
  /**
   * Text the user typed into the app's memory search, never a worker's
   * (target §6.2). Its full-text matches (C105) are fused with the vector
   * ranking, and `score` becomes the fused score.
   */
  text?: string;
};
/** The caller's limits (target §12: libraries take them as parameters). */
export type OwnerSearchPolicy = {
  /** At most this many active memories in the chats: rank them all exactly. */
  exactMaxRows: number;
  /**
   * Above it: rank `k × overfetch` approximate neighbours, then filter to the
   * chats. A text search fuses the top `k × overfetch` of each ranking.
   */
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
  /**
   * Cosine similarity to the query, in [-1, 1]; for a text search, the
   * reciprocal rank fusion of its vector and full-text ranks.
   */
  score: number;
  citations: OwnerMemoryCitation[];
  calendar: CalendarHead[];
};
/**
 * How much of the chats the ranking saw: `exact` compared every active,
 * indexed memory; `approximate` ranked the in-scope share of the nearest
 * neighbours. `candidates` is the number of memories ranked. A text search
 * also counts `textMatches`, the chats' full-text index rows that matched,
 * before inactive memories and failed exact checks are dropped.
 */
type OwnerSearchCoverage = {
  method: "exact" | "approximate";
  candidates: number;
  textMatches?: number;
};
export type OwnerSearchResult = {
  hits: OwnerMemoryHit[];
  coverage: OwnerSearchCoverage;
};

type Row = {
  method: "exact" | "approximate";
  candidates: number;
  text_matches: number | null;
  memory_id: string | null;
  score: number | null;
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
  // The statement builds this array itself, unordered: [source message id, revision, sent at].
  const rows = JSON.parse(json) as [string, string, string][];
  return rows
    .sort(oldestCitationFirst)
    .map(([sourceMessageId, revision, sentAt]) => ({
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
  // The statement builds this array itself, unordered; the table's CHECKs fix which fields each kind has.
  const rows = JSON.parse(json) as HeadRow[];
  rows.sort((a, b) => binaryOrder(a[0], b[0]));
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
    score: row.score!,
    citations: citationsOf(row.citations),
    calendar: calendarOf(row.calendar),
  };
}

// Reciprocal rank fusion's constant (Cormack, Clarke and Büttcher, SIGIR 2009):
// a memory at rank r of a ranking adds 1 / (60 + r), so no single ranking's
// top places dominate the fused order.
const FUSION_RANK_OFFSET = 60;

/** The vector ranking: every active memory of the chats, or the index's neighbours among them. */
function vectorCandidates(
  search: r<OwnerSearch>,
  policy: r<OwnerSearchPolicy>,
) {
  // libSQL binds the bytes as a BLOB without writing them.
  const vector = search.vector as Uint8Array;
  const everywhere = search.chatKeys === "all";
  const chats = JSON.stringify(everywhere ? [] : search.chatKeys);
  // A chat filter that every row passes when the search covers the whole database.
  const inChats = everywhere
    ? sql`true`
    : sql`memory.chat_key IN (SELECT value FROM json_each(${chats}))`;
  const max = policy.exactMaxRows;
  // Constant WHERE terms run once before their loop, so only one branch scans.
  return sql`scope AS (
      SELECT memory.id AS memory_id FROM memories AS memory
      JOIN memory_active AS active ON active.memory_id = memory.id
      WHERE ${inChats}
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
        AND ${inChats}
    )`;
}

/**
 * The full-text ranking (C105). The match names the chats, so the index
 * yields only their rows (`text_index`, counted as `textMatches`); each is
 * then read by key, kept if active and, for a Chinese run of three or more
 * characters, if its text holds the run (`instr()` on matched rows only).
 */
function textRanking(
  plan: r<SearchPlan>,
  chatKeys: readonly string[] | "all",
  depth: number,
) {
  // A query with nothing to search for matches nothing (C105).
  const index =
    plan.match === "" || (chatKeys !== "all" && chatKeys.length === 0)
      ? sql`SELECT NULL AS text_row, NULL AS relevance WHERE false`
      : sql`SELECT rowid AS text_row, bm25(memory_fts, 0.0, 1.0) AS relevance
          FROM memory_fts WHERE memory_fts MATCH ${chatMatch(plan, chatKeys)}`;
  const confirm = sql.join(
    plan.confirm.map((run) => sql`AND instr(memory.content, ${run}) > 0`),
    sql` `,
  );
  return sql`text_index AS MATERIALIZED (${index}),
    text_hits AS (
      SELECT text.memory_id,
        ROW_NUMBER() OVER (ORDER BY hit.relevance, text.memory_id) AS position
      FROM text_index AS hit
      JOIN memory_fts_rows AS text ON text.id = hit.text_row
      JOIN memory_active AS active ON active.memory_id = text.memory_id
      JOIN memories AS memory ON memory.id = text.memory_id
      WHERE true ${confirm}
      ORDER BY position LIMIT ${depth}
    )`;
}

/**
 * `top`: the `k` best memories with their score and order. Without text, the
 * nearest by cosine distance; with text, the reciprocal rank fusion of each
 * ranking's top `depth`.
 */
function topOf(
  search: r<OwnerSearch>,
  plan: r<SearchPlan> | undefined,
  depth: number,
): RawBuilder<unknown> {
  if (plan === undefined)
    return sql`top AS (
      SELECT memory_id, 1 - distance AS score,
        ROW_NUMBER() OVER (ORDER BY distance, memory_id) AS position
      FROM candidates ORDER BY position LIMIT ${search.k}
    )`;
  return sql`${textRanking(plan, search.chatKeys, depth)},
    vector_hits AS (
      SELECT memory_id, ROW_NUMBER() OVER (ORDER BY distance, memory_id) AS position
      FROM candidates ORDER BY position LIMIT ${depth}
    ),
    fused AS (
      SELECT memory_id, SUM(1.0 / (${FUSION_RANK_OFFSET} + position)) AS score
      FROM (SELECT memory_id, position FROM vector_hits
        UNION ALL SELECT memory_id, position FROM text_hits)
      GROUP BY memory_id
    ),
    top AS (
      SELECT memory_id, score,
        ROW_NUMBER() OVER (ORDER BY score DESC, memory_id) AS position
      FROM fused ORDER BY position LIMIT ${search.k}
    )`;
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
 * With `text`, the chats' full-text matches are ranked by BM25 beside the
 * vectors, and the top `k × overfetch` of each ranking are fused by
 * reciprocal rank; a memory either ranking finds may be a hit. No part of the
 * statement reads more than the chats' rows.
 */
export async function searchOwnerMemories(
  db: Kysely<TenantSchema>,
  search: r<OwnerSearch>,
  policy: r<OwnerSearchPolicy>,
): Promise<OwnerSearchResult> {
  checked(search, policy);
  const plan = search.text === undefined ? undefined : parseQuery(search.text);
  const textMatches =
    plan === undefined ? sql`NULL` : sql`(SELECT COUNT(*) FROM text_index)`;
  const result = await sql<Row>`WITH ${vectorCandidates(search, policy)},
    ${topOf(search, plan, search.k * policy.overfetch)}
    SELECT
      CASE WHEN (SELECT yes FROM small) THEN 'exact' ELSE 'approximate' END AS method,
      (SELECT COUNT(*) FROM candidates) AS candidates,
      ${textMatches} AS text_matches,
      top.memory_id, top.score, memory.chat_key, memory.content,
      memory.speaker_ref, memory.subject_ref,
      memory.source_start_at, memory.source_end_at,
      (SELECT json_group_array(json_array(
          source.source_message_id, source.revision, source.sent_at))
        FROM memory_citations AS citation
        JOIN source_messages AS source ON source.id = citation.source_ref_id
        WHERE citation.memory_id = top.memory_id) AS citations,
      (SELECT json_group_array(json_array(entry.id, entry.kind, entry.from_date,
          entry.to_date, entry.from_at, entry.to_at, entry.time_zone))
        FROM calendar_entries AS entry
        WHERE entry.memory_id = top.memory_id AND entry.kind <> 'cancel'
          AND NOT EXISTS (SELECT 1 FROM calendar_entries AS next
            WHERE next.previous_entry_id = entry.id)) AS calendar
    FROM (SELECT 1) AS coverage
    LEFT JOIN top ON 1
    LEFT JOIN memories AS memory ON memory.id = top.memory_id
    ORDER BY top.position`.execute(db);
  const first = result.rows[0];
  if (first === undefined) throw new TypeError("Owner search returns a row");
  const coverage: OwnerSearchCoverage = {
    method: first.method,
    candidates: Number(first.candidates),
  };
  if (first.text_matches !== null)
    coverage.textMatches = Number(first.text_matches);
  return { hits: result.rows.flatMap((row) => hitOf(row) ?? []), coverage };
}
