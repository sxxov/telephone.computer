import {
  CanonicalChatRef,
  OpaqueId,
  type CanonicalChatRef as CanonicalChatRefType,
} from "@telephone/contracts/source";
import { canonicalChatKey } from "@telephone/contracts/source";
import { CalendarDate, CanonicalUtcInstant } from "@telephone/contracts/memory";
import { sql, type Kysely, type Transaction } from "kysely";

import type { TenantSchema } from "../../storage/src/tenant.js";

const CANDIDATE_LIMIT = 256;
const CITATION_LIMIT = 512;
const RESPONSE_BYTE_LIMIT = 256 * 1024;

export type CalendarWindow =
  | { kind: "date"; fromDate: string; toDate: string }
  | { kind: "timed"; fromAt: string; toAt: string };

export interface ActiveCalendarCursor {
  connectionId: string;
  chatKey: string;
  window: CalendarWindow;
  start: string;
  entryId: string;
}

export interface CalendarHistoryCursor {
  connectionId: string;
  chatKey: string;
  recordedAt: string;
  entryId: string;
}

export interface CalendarCitation {
  sourceRefId: string;
  current: boolean;
}

export type CalendarValue =
  | { kind: "date"; fromDate: string; toDate: string }
  | {
      kind: "instant" | "range";
      fromAt: string;
      toAt: string;
      timeZone: string;
      timeZoneSourceRefId: string;
    }
  | { kind: "cancel" };

export interface ActiveCalendarEntry {
  id: string;
  memoryId: string;
  previousEntryId: string | null;
  value: Exclude<CalendarValue, { kind: "cancel" }>;
  citations: string[];
}

export interface CalendarHistoryEntry {
  id: string;
  memoryId: string;
  previousEntryId: string | null;
  successorEntryId: string | null;
  value: CalendarValue;
  citations: CalendarCitation[];
  status: {
    head: boolean;
    replaced: boolean;
    cancelled: boolean;
    memorySuperseded: boolean;
    memorySourceInvalid: boolean;
    evidenceCurrent: boolean;
  };
}

export interface CalendarCoverage {
  candidatesExamined: number;
  moreMayRemain: boolean;
}

export interface ActiveCalendarPage {
  kind: "page";
  entries: ActiveCalendarEntry[];
  next: ActiveCalendarCursor | null;
  coverage: CalendarCoverage;
}

export interface CalendarHistoryPage {
  kind: "page";
  entries: CalendarHistoryEntry[];
  next: CalendarHistoryCursor | null;
  coverage: CalendarCoverage;
}

export interface CalendarOversizePage {
  kind: "oversize";
  next: ActiveCalendarCursor | CalendarHistoryCursor | null;
  coverage: CalendarCoverage;
}

type CalendarCandidateRow = {
  id: string;
  memory_id: string;
  previous_entry_id: string | null;
  connection_id: string;
  chat_key: string;
  recorded_at: string;
  kind: "date" | "instant" | "range" | "cancel";
  from_at: string | null;
  to_at: string | null;
  from_date: string | null;
  to_date: string | null;
  time_zone: string | null;
  time_zone_source_ref_id: string | null;
  memory_connection_id: string;
  network: string;
  account_id: string;
  realm_id: string | null;
  conversation_id: string;
  memory_recorded_at: string;
  active_memory_id: string | null;
  successor_entry_id: string | null;
  memory_superseded: number;
  memory_source_invalid: number;
};

type CitationRow = {
  memory_id: string;
  source_ref_id: string;
  current: number;
};

type CalendarReader = Kysely<TenantSchema> | Transaction<TenantSchema>;

interface CandidateProgress {
  start: string;
  id: string;
}

type CalendarCandidateScan =
  | { kind: "date" | "timed"; end: string; after: CandidateProgress | null }
  | { kind: "history"; after: CandidateProgress | null };

function exactChat(
  connectionId: string,
  row: r<CalendarCandidateRow>,
  chat: r<CanonicalChatRefType>,
  key: string,
): boolean {
  return (
    row.connection_id === connectionId &&
    row.chat_key === key &&
    row.memory_connection_id === connectionId &&
    row.network === chat.network &&
    row.account_id === chat.accountId &&
    row.realm_id === (chat.realmId ?? null) &&
    row.conversation_id === chat.conversationId &&
    row.memory_recorded_at === row.recorded_at
  );
}

function calendarValue(row: r<CalendarCandidateRow>): CalendarValue | null {
  if (
    row.kind === "date" &&
    row.from_date !== null &&
    row.to_date !== null &&
    row.from_at === null &&
    row.to_at === null &&
    row.time_zone === null &&
    row.time_zone_source_ref_id === null
  ) {
    return { kind: "date", fromDate: row.from_date, toDate: row.to_date };
  }
  if (
    (row.kind === "instant" || row.kind === "range") &&
    row.from_at !== null &&
    row.to_at !== null &&
    row.from_date === null &&
    row.to_date === null &&
    row.time_zone !== null &&
    row.time_zone_source_ref_id !== null
  ) {
    return {
      kind: row.kind,
      fromAt: row.from_at,
      toAt: row.to_at,
      timeZone: row.time_zone,
      timeZoneSourceRefId: row.time_zone_source_ref_id,
    };
  }
  if (
    row.kind === "cancel" &&
    row.previous_entry_id !== null &&
    row.from_at === null &&
    row.to_at === null &&
    row.from_date === null &&
    row.to_date === null &&
    row.time_zone === null &&
    row.time_zone_source_ref_id === null
  ) {
    return { kind: "cancel" };
  }
  return null;
}

function dateWindowValid(window: r<CalendarWindow>): boolean {
  if (window.kind === "date") {
    return (
      CalendarDate.allows(window.fromDate) &&
      CalendarDate.allows(window.toDate) &&
      window.fromDate < window.toDate
    );
  }
  return (
    CanonicalUtcInstant.allows(window.fromAt) &&
    CanonicalUtcInstant.allows(window.toAt) &&
    window.fromAt < window.toAt
  );
}

function withinWindow(
  row: r<CalendarCandidateRow>,
  window: r<CalendarWindow>,
): boolean {
  if (window.kind === "date") {
    return (
      row.kind === "date" &&
      row.from_date !== null &&
      row.to_date !== null &&
      row.from_date < window.toDate &&
      row.to_date > window.fromDate
    );
  }
  if (
    (row.kind !== "instant" && row.kind !== "range") ||
    row.from_at === null ||
    row.to_at === null ||
    row.from_at >= window.toAt
  ) {
    return false;
  }
  return row.kind === "instant"
    ? row.from_at >= window.fromAt
    : row.to_at > window.fromAt;
}

async function selectCalendarCandidates(
  db: r<CalendarReader>,
  connectionId: string,
  chatKey: string,
  scan: r<CalendarCandidateScan>,
): Promise<CalendarCandidateRow[]> {
  const history = scan.kind === "history";
  const startColumn = history
    ? "recorded_at"
    : scan.kind === "date"
      ? "from_date"
      : "from_at";
  const direction = history ? sql`DESC` : sql`ASC`;
  const operator = history ? "<" : ">";
  const sourceColumn = sql.ref(`source.${startColumn}`);
  const domain = history
    ? sql``
    : scan.kind === "date"
      ? sql`AND source.kind = 'date' AND source.from_date < ${scan.end}`
      : sql`AND source.kind IN ('instant', 'range') AND source.from_at < ${scan.end}`;
  const after =
    scan.after === null
      ? sql``
      : sql`AND (${sourceColumn}, source.id) ${sql.raw(operator)} (${scan.after.start}, ${scan.after.id})`;
  const result = await sql<CalendarCandidateRow>`
    WITH candidate_entries AS (
      SELECT source.* FROM calendar_entries AS source
      WHERE source.connection_id = ${connectionId}
        AND source.chat_key = ${chatKey} ${domain} ${after}
      ORDER BY ${sourceColumn} ${direction}, source.id ${direction}
      LIMIT ${CANDIDATE_LIMIT}
    )
    SELECT entry.*, memory.connection_id AS memory_connection_id,
      memory.network, memory.account_id, memory.realm_id,
      memory.conversation_id, memory.recorded_at AS memory_recorded_at,
      active.memory_id AS active_memory_id,
      (SELECT child.id FROM calendar_entries AS child
        WHERE child.previous_entry_id = entry.id) AS successor_entry_id,
      EXISTS(SELECT 1 FROM memory_supersessions AS edge
        WHERE edge.old_memory_id = memory.id) AS memory_superseded,
    EXISTS(SELECT 1 FROM memory_invalidations AS invalidation
      WHERE invalidation.memory_id = memory.id) AS memory_source_invalid
    FROM candidate_entries AS entry
    JOIN memory_events AS memory ON memory.id = entry.memory_id
    LEFT JOIN memory_active AS active ON active.memory_id = memory.id`.execute(
    db,
  );
  result.rows.sort(
    (left: r<CalendarCandidateRow>, right: r<CalendarCandidateRow>) => {
      const leftStart = history
        ? left.recorded_at
        : scan.kind === "date"
          ? (left.from_date ?? "")
          : (left.from_at ?? "");
      const rightStart = history
        ? right.recorded_at
        : scan.kind === "date"
          ? (right.from_date ?? "")
          : (right.from_at ?? "");
      if (leftStart !== rightStart) {
        return history
          ? leftStart < rightStart
            ? 1
            : -1
          : leftStart < rightStart
            ? -1
            : 1;
      }
      if (left.id === right.id) return 0;
      const idOrder = Buffer.compare(
        Buffer.from(left.id, "utf8"),
        Buffer.from(right.id, "utf8"),
      );
      return history ? -idOrder : idOrder;
    },
  );
  return result.rows;
}

async function readCitations(
  db: r<CalendarReader>,
  rows: r<CalendarCandidateRow[]>,
): Promise<Map<string, CalendarCitation[]>> {
  const ids = [
    ...new Set(rows.map((row: r<CalendarCandidateRow>) => row.memory_id)),
  ];
  if (ids.length === 0) return new Map();
  const result = await sql<CitationRow>`
    SELECT memory_id, source_ref_id, current FROM (
      SELECT citation.memory_id, citation.source_ref_id,
        CASE WHEN source.status = 'present'
          AND head.current_source_ref_id = source.id
          AND parent.status = 'active' THEN 1 ELSE 0 END AS current,
        ROW_NUMBER() OVER (
          PARTITION BY citation.memory_id ORDER BY citation.source_ref_id
        ) AS citation_number
      FROM memory_citations AS citation
      JOIN source_refs AS source ON source.id = citation.source_ref_id
      LEFT JOIN source_heads AS head ON head.message_key = source.message_key
      LEFT JOIN source_parent_heads AS parent ON parent.parent_key = source.parent_key
      WHERE citation.memory_id IN (${sql.join(ids)})
    ) WHERE citation_number <= 101
    ORDER BY memory_id, source_ref_id`.execute(db);
  const citations = new Map<string, CalendarCitation[]>();
  for (const row of result.rows) {
    const list = citations.get(row.memory_id) ?? [];
    list.push({ sourceRefId: row.source_ref_id, current: row.current === 1 });
    citations.set(row.memory_id, list);
  }
  return citations;
}

function evidenceIsCurrent(citations: r<CalendarCitation[]>): boolean {
  return (
    citations.length > 0 &&
    citations.length <= 100 &&
    citations.every((citation: r<CalendarCitation>) => citation.current)
  );
}

function activeCursorMatches(
  cursor: r<ActiveCalendarCursor>,
  connectionId: string,
  chatKey: string,
  window: r<CalendarWindow>,
): boolean {
  return (
    cursor.connectionId === connectionId &&
    cursor.chatKey === chatKey &&
    OpaqueId.allows(cursor.entryId) &&
    cursor.window.kind === window.kind &&
    (window.kind === "date"
      ? cursor.window.kind === "date" &&
        CalendarDate.allows(cursor.start) &&
        cursor.window.fromDate === window.fromDate &&
        cursor.window.toDate === window.toDate
      : cursor.window.kind === "timed" &&
        CanonicalUtcInstant.allows(cursor.start) &&
        cursor.window.fromAt === window.fromAt &&
        cursor.window.toAt === window.toAt)
  );
}

function historyCursorMatches(
  cursor: r<CalendarHistoryCursor>,
  connectionId: string,
  chatKey: string,
): boolean {
  return (
    cursor.connectionId === connectionId &&
    cursor.chatKey === chatKey &&
    CanonicalUtcInstant.allows(cursor.recordedAt) &&
    OpaqueId.allows(cursor.entryId)
  );
}

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function pageFits<T extends object>(value: r<T>): boolean {
  return utf8Bytes(JSON.stringify(value)) <= RESPONSE_BYTE_LIMIT;
}

function validLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Calendar page limit must be between 1 and 100");
  }
}

function progressOf(row: r<CalendarCandidateRow>): CandidateProgress {
  return { start: row.from_date ?? row.from_at ?? row.recorded_at, id: row.id };
}

function activeNext(
  connectionId: string,
  chatKey: string,
  window: r<CalendarWindow>,
  progress: r<CandidateProgress> | null,
): ActiveCalendarCursor | null {
  return progress === null
    ? null
    : {
        connectionId,
        chatKey,
        window: { ...window },
        start: progress.start,
        entryId: progress.id,
      };
}

function historyNext(
  connectionId: string,
  chatKey: string,
  row: r<CalendarCandidateRow> | null,
): CalendarHistoryCursor | null {
  return row === null
    ? null
    : { connectionId, chatKey, recordedAt: row.recorded_at, entryId: row.id };
}

export async function readOwnerActiveCalendar(
  db: r<Kysely<TenantSchema>>,
  connectionId: string,
  chat: r<CanonicalChatRefType>,
  window: r<CalendarWindow>,
  limit: number,
  cursor: r<ActiveCalendarCursor> | null = null,
): Promise<ActiveCalendarPage | CalendarOversizePage> {
  validLimit(limit);
  const stableChat: CanonicalChatRefType = { ...chat };
  const stableWindow: CalendarWindow = { ...window };
  const stableCursor: ActiveCalendarCursor | null =
    cursor === null ? null : { ...cursor, window: { ...cursor.window } };
  if (
    !OpaqueId.allows(connectionId) ||
    !CanonicalChatRef.allows(stableChat) ||
    !dateWindowValid(stableWindow)
  ) {
    throw new Error("Invalid calendar reader scope");
  }
  const key = canonicalChatKey(stableChat);
  if (
    stableCursor !== null &&
    !activeCursorMatches(stableCursor, connectionId, key, stableWindow)
  ) {
    throw new Error("Calendar cursor scope mismatch");
  }
  const { candidates, citations } = await db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      const selected = await selectCalendarCandidates(trx, connectionId, key, {
        kind: stableWindow.kind,
        end:
          stableWindow.kind === "date"
            ? stableWindow.toDate
            : stableWindow.toAt,
        after:
          stableCursor === null
            ? null
            : { start: stableCursor.start, id: stableCursor.entryId },
      });
      return {
        candidates: selected,
        citations: await readCitations(trx, selected),
      };
    });
  const entries: ActiveCalendarEntry[] = [];
  let citationCount = 0;
  let progress: CandidateProgress | null =
    stableCursor === null
      ? null
      : { start: stableCursor.start, id: stableCursor.entryId };
  let examined = 0;
  let moreMayRemain = candidates.length === CANDIDATE_LIMIT;

  for (const row of candidates) {
    examined++;
    const rowProgress = progressOf(row);
    const rowCursor = activeNext(connectionId, key, stableWindow, rowProgress);
    // A filtered row can enlarge the cursor after the last included entry.
    if (
      !pageFits({
        kind: "page",
        entries,
        next: rowCursor,
        coverage: {
          candidatesExamined: CANDIDATE_LIMIT,
          moreMayRemain: false,
        },
      })
    ) {
      moreMayRemain = true;
      if (entries.length === 0)
        return {
          kind: "oversize",
          next: activeNext(connectionId, key, stableWindow, progress),
          coverage: { candidatesExamined: examined, moreMayRemain: true },
        };
      break;
    }
    const refs = citations.get(row.memory_id) ?? [];
    const value = calendarValue(row);
    if (
      !exactChat(connectionId, row, stableChat, key) ||
      row.active_memory_id === null ||
      row.successor_entry_id !== null ||
      row.kind === "cancel" ||
      value === null ||
      value.kind === "cancel" ||
      !withinWindow(row, stableWindow) ||
      !evidenceIsCurrent(refs)
    ) {
      progress = rowProgress;
      continue;
    }
    if (
      entries.length >= limit ||
      citationCount + refs.length > CITATION_LIMIT
    ) {
      moreMayRemain = true;
      if (entries.length === 0 && citationCount === 0) {
        return {
          kind: "oversize",
          next: activeNext(connectionId, key, stableWindow, progress),
          coverage: { candidatesExamined: examined, moreMayRemain: true },
        };
      }
      break;
    }
    const entry: ActiveCalendarEntry = {
      id: row.id,
      memoryId: row.memory_id,
      previousEntryId: row.previous_entry_id,
      value,
      citations: refs.map(
        (citation: r<CalendarCitation>) => citation.sourceRefId,
      ),
    };
    const nextProgress = rowProgress;
    const next = activeNext(connectionId, key, stableWindow, nextProgress);
    const page: ActiveCalendarPage = {
      kind: "page",
      entries: [...entries, entry],
      next,
      coverage: {
        candidatesExamined: CANDIDATE_LIMIT,
        moreMayRemain: false,
      },
    };
    if (!pageFits(page)) {
      moreMayRemain = true;
      if (entries.length === 0) {
        return {
          kind: "oversize",
          next: activeNext(connectionId, key, stableWindow, progress),
          coverage: { candidatesExamined: examined, moreMayRemain: true },
        };
      }
      break;
    }
    entries.push(entry);
    citationCount += refs.length;
    progress = nextProgress;
    if (entries.length === limit && examined < candidates.length) {
      moreMayRemain = true;
      break;
    }
  }
  const next = moreMayRemain
    ? activeNext(connectionId, key, stableWindow, progress)
    : null;
  const page: ActiveCalendarPage = {
    kind: "page",
    entries,
    next,
    coverage: { candidatesExamined: examined, moreMayRemain },
  };
  if (!pageFits(page)) {
    return { kind: "oversize", next: stableCursor, coverage: page.coverage };
  }
  return page;
}

export async function readOwnerCalendarHistory(
  db: r<Kysely<TenantSchema>>,
  connectionId: string,
  chat: r<CanonicalChatRefType>,
  limit: number,
  cursor: r<CalendarHistoryCursor> | null = null,
): Promise<CalendarHistoryPage | CalendarOversizePage> {
  validLimit(limit);
  const stableChat: CanonicalChatRefType = { ...chat };
  const stableCursor: CalendarHistoryCursor | null =
    cursor === null ? null : { ...cursor };
  if (!OpaqueId.allows(connectionId) || !CanonicalChatRef.allows(stableChat)) {
    throw new Error("Invalid calendar reader scope");
  }
  const key = canonicalChatKey(stableChat);
  if (
    stableCursor !== null &&
    !historyCursorMatches(stableCursor, connectionId, key)
  ) {
    throw new Error("Calendar cursor scope mismatch");
  }
  const { candidates, citations } = await db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      const selected = await selectCalendarCandidates(trx, connectionId, key, {
        kind: "history",
        after:
          stableCursor === null
            ? null
            : {
                start: stableCursor.recordedAt,
                id: stableCursor.entryId,
              },
      });
      return {
        candidates: selected,
        citations: await readCitations(trx, selected),
      };
    });
  const entries: CalendarHistoryEntry[] = [];
  let citationCount = 0;
  let lastConsumed: CalendarCandidateRow | null = null;
  let examined = 0;
  let moreMayRemain = candidates.length === CANDIDATE_LIMIT;

  for (const row of candidates) {
    examined++;
    if (
      !pageFits({
        kind: "page",
        entries,
        next: historyNext(connectionId, key, row),
        coverage: {
          candidatesExamined: CANDIDATE_LIMIT,
          moreMayRemain: false,
        },
      })
    ) {
      moreMayRemain = true;
      if (entries.length === 0)
        return {
          kind: "oversize",
          next: historyNext(connectionId, key, lastConsumed) ?? stableCursor,
          coverage: { candidatesExamined: examined, moreMayRemain: true },
        };
      break;
    }
    const refs = citations.get(row.memory_id) ?? [];
    if (!exactChat(connectionId, row, stableChat, key) || refs.length > 100) {
      lastConsumed = row;
      continue;
    }
    const value = calendarValue(row);
    if (value === null) {
      lastConsumed = row;
      continue;
    }
    const evidenceCurrent =
      row.memory_source_invalid !== 1 && evidenceIsCurrent(refs);
    const entry: CalendarHistoryEntry = {
      id: row.id,
      memoryId: row.memory_id,
      previousEntryId: row.previous_entry_id,
      successorEntryId: row.successor_entry_id,
      value,
      citations: refs,
      status: {
        head: row.successor_entry_id === null,
        replaced: row.successor_entry_id !== null,
        cancelled: value.kind === "cancel" && evidenceCurrent,
        memorySuperseded: row.memory_superseded === 1,
        memorySourceInvalid: row.memory_source_invalid === 1,
        evidenceCurrent,
      },
    };
    if (
      entries.length >= limit ||
      citationCount + refs.length > CITATION_LIMIT
    ) {
      moreMayRemain = true;
      if (entries.length === 0 && citationCount === 0) {
        return {
          kind: "oversize",
          next: historyNext(connectionId, key, lastConsumed),
          coverage: { candidatesExamined: examined, moreMayRemain: true },
        };
      }
      break;
    }
    const next = historyNext(connectionId, key, row);
    const page: CalendarHistoryPage = {
      kind: "page",
      entries: [...entries, entry],
      next,
      coverage: {
        candidatesExamined: CANDIDATE_LIMIT,
        moreMayRemain: false,
      },
    };
    if (!pageFits(page)) {
      moreMayRemain = true;
      if (entries.length === 0) {
        return {
          kind: "oversize",
          next: historyNext(connectionId, key, lastConsumed) ?? stableCursor,
          coverage: { candidatesExamined: examined, moreMayRemain: true },
        };
      }
      break;
    }
    entries.push(entry);
    citationCount += refs.length;
    lastConsumed = row;
    if (entries.length === limit && examined < candidates.length) {
      moreMayRemain = true;
      break;
    }
  }
  const next = moreMayRemain
    ? historyNext(connectionId, key, lastConsumed)
    : null;
  const page: CalendarHistoryPage = {
    kind: "page",
    entries,
    next,
    coverage: { candidatesExamined: examined, moreMayRemain },
  };
  if (!pageFits(page)) {
    return { kind: "oversize", next: stableCursor, coverage: page.coverage };
  }
  return page;
}
