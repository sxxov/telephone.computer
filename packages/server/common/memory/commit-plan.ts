import type { CommitJob } from "@common/contracts/http/internal/commit";
import {
  insertCalendarEntries,
  type CalendarRow,
} from "@server/common/tenant-db/queries/calendar";
import {
  guardCommit,
  releaseCommitGuard,
} from "@server/common/tenant-db/queries/fences";
import { insertMemoryVectors } from "@server/common/tenant-db/queries/memory-index";
import {
  insertCitations,
  insertMemories,
  insertSupersessions,
  invalidateCiting,
} from "@server/common/tenant-db/queries/memories";
import {
  outboxInvalidated,
  outboxSuperseded,
} from "@server/common/tenant-db/queries/outbox";
import { insertReceipt } from "@server/common/tenant-db/queries/receipts";
import {
  recordEdit,
  type SourceEdit,
} from "@server/common/tenant-db/queries/source-changes";
import {
  insertSourceMessages,
  sourceRefId,
} from "@server/common/tenant-db/queries/sources";
import type { TenantStatement } from "@server/common/tenant-db/queries/statements";
import { decodeVector } from "./vectors";

export type CommitPlanInput = {
  /** The job's chat; every row of the batch belongs to it. */
  chatKey: string;
  results: r<CommitJob>;
  now: number;
  /** New row ids (UUIDv7 in the API); passing them in keeps the plan pure. */
  newId: () => string;
  /** A `source_change` job's edit (its payload): the commit makes that revision current. */
  edit?: Omit<SourceEdit, "chatKey">;
};
export type CommitPlan = {
  statements: readonly TenantStatement[];
  memoryIds: readonly string[];
  /** Whether the batch may write outbox rows that `apply_outbox` must apply. */
  writesOutbox: boolean;
};
type Entry = CommitJob["calendar"][number];

/** Each new memory's index row, in the same batch as the memory (target §5.2). */
function vectorRows(results: r<CommitJob>, memoryIds: readonly string[]) {
  const embeddings = results.embeddings;
  if (embeddings === undefined) return [];
  return insertMemoryVectors(
    embeddings.vectors.map((vector, index) => ({
      memoryId: memoryIds[index]!,
      model: embeddings.model,
      dims: embeddings.dims,
      embedding: decodeVector(vector),
    })),
  );
}

function calendarFields(
  entry: r<Entry>,
  ref: (source: r<{ sourceMessageId: string; revision: string }>) => string,
) {
  const none = {
    fromAt: null,
    toAt: null,
    fromDate: null,
    toDate: null,
    timeZone: null,
    timeZoneSourceRefId: null,
  };
  if (entry.kind === "date")
    return { ...none, fromDate: entry.fromDate, toDate: entry.toDate };
  if (entry.kind === "cancel") return none;
  return {
    ...none,
    fromAt: entry.fromAt,
    toAt: entry.toAt,
    timeZone: entry.timeZone,
    timeZoneSourceRefId: ref(entry.timeZoneSource),
  };
}

/**
 * Turns one window's validated results into the tenant batch (target §5.4):
 * the commit guard at the claimed fence, the processing receipt, the rows
 * (each new memory with its vector),
 * the outbox rows, and last the guard's removal. libSQL runs it as one
 * transaction, so a stale fence or any failing row rolls all of it back.
 */
/** Each new memory with its vector, citations, supersession links and calendar entries. */
function memoryRows(
  input: r<CommitPlanInput>,
  memoryIds: readonly string[],
  calendar: readonly r<CalendarRow>[],
  ref: (source: r<{ sourceMessageId: string; revision: string }>) => string,
): TenantStatement[] {
  const { chatKey, results, now } = input;
  const memoryId = (index: number) => memoryIds[index]!;
  return [
    ...insertMemories(
      results.memories.map((memory, index) => ({
        id: memoryId(index),
        chatKey,
        content: memory.content,
        subjectRef: memory.subjectRef ?? null,
        speakerRef: memory.speakerRef ?? null,
        sourceStartAt: memory.sourceStartAt,
        sourceEndAt: memory.sourceEndAt,
        extractionKey: results.extractionKey,
        modelRev: results.modelRev,
        promptRev: results.promptRev,
        createdAt: now,
      })),
    ),
    ...vectorRows(results, memoryIds),
    ...insertCitations(
      results.citations.map((citation) => ({
        memoryId: memoryId(citation.memory),
        sourceRefId: ref(citation),
      })),
    ),
    ...insertSupersessions(
      results.supersessions.map((link) => ({
        oldMemoryId: link.supersedesMemoryId,
        newMemoryId: memoryId(link.memory),
      })),
    ),
    ...insertCalendarEntries(calendar),
  ];
}

/**
 * Turns one window's validated results into the tenant batch (target §5.4):
 * the commit guard at the claimed fence, the processing receipt, the rows
 * (each new memory with its vector),
 * the outbox rows, and last the guard's removal. libSQL runs it as one
 * transaction, so a stale fence or any failing row rolls all of it back.
 * An edit job's commit records its revision as current and invalidates the
 * memories citing older ones in SQL (target §4.3, C51), as the edit's
 * report already did (P2-13); other revisions a commit lists are made
 * current only by their own edit reports.
 */
export function planCommit(input: r<CommitPlanInput>): CommitPlan {
  const { chatKey, results, now } = input;
  const ref = (source: r<{ sourceMessageId: string; revision: string }>) =>
    sourceRefId(chatKey, source.sourceMessageId, source.revision);
  const memoryIds = results.memories.map(() => input.newId());
  const invalidations = results.invalidations.map((invalidation) => ({
    sourceRefId: ref(invalidation),
    reason: invalidation.reason,
  }));
  const calendar: CalendarRow[] = results.calendar.map((entry) => ({
    id: input.newId(),
    memoryId: memoryIds[entry.memory]!,
    previousEntryId: entry.previousEntryId,
    chatKey,
    recordedAt: now,
    kind: entry.kind,
    ...calendarFields(entry, ref),
  }));
  const prefix = input.newId();
  const edit = input.edit;
  const outbox = [
    ...outboxSuperseded(
      prefix,
      results.supersessions.map((link) => link.supersedesMemoryId),
      now,
    ),
    ...invalidations.map((invalidation) =>
      outboxInvalidated(prefix, invalidation, now),
    ),
  ];
  return {
    statements: [
      guardCommit(chatKey, results.fenceGeneration),
      insertReceipt(results.extractionKey, results.resultDigest, now),
      ...insertSourceMessages(chatKey, results.sourceMessages),
      // Before the new memories, so only memories committed earlier are invalidated.
      ...(edit === undefined
        ? []
        : recordEdit(prefix, { chatKey, ...edit }, now)),
      ...invalidations.flatMap((invalidation) =>
        invalidateCiting(invalidation.sourceRefId, invalidation.reason, now),
      ),
      ...memoryRows(input, memoryIds, calendar, ref),
      ...outbox,
      releaseCommitGuard(chatKey),
    ],
    memoryIds,
    writesOutbox: outbox.length > 0 || edit !== undefined,
  };
}
