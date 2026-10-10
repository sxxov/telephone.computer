import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import type { MemoryExtractionCandidate } from "@telephone/contracts/memory";
import {
  sourceParentKey,
  sourcePartKey,
  type CanonicalChatRef,
  type SourceMessageRef,
} from "@telephone/contracts/source";
import type { Kysely } from "kysely";
import {
  admitMemoryExtractionPacket,
  type MemoryExtractionMaterial,
} from "../../packages/memory/src/extraction-packet.js";
import {
  EXTRACTION_DEADLINE_MS,
  extractOpenAIMemory,
} from "../../packages/memory/src/openai-extraction.js";
import { readOwnerActiveMemories } from "../../packages/memory/src/project.js";
import {
  readOwnerActiveCalendar,
  readOwnerCalendarHistory,
  type CalendarHistoryEntry,
  type CalendarWindow,
} from "../../packages/memory/src/calendar.js";
import { prepareNoMemoryCommit } from "../../packages/memory/src/no-candidate.js";
import {
  validateMemoryCandidate,
  type MemoryCandidateJob,
  type MemoryCommitMetadata,
} from "../../packages/memory/src/validate.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  TenantWriter,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import type { ConditionalSourceChange } from "../../packages/storage/src/source-change.js";
import type { OpenAIRequest } from "../../packages/suggest/src/openai-responses.js";

const TENANT_ID = "owner-memory-kernel";
const DATABASE_NAME = "database-memory-kernel";
const CONNECTION_ID = "connection-memory-kernel";
const CHAT: CanonicalChatRef = {
  network: "whatsapp",
  accountId: "account-memory-kernel",
  conversationId: "conversation-memory-kernel",
};
const writers: TenantWriter[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const writer of writers) await writer.close();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  writers.length = 0;
  directories.length = 0;
});

interface KernelFixture {
  db: Kysely<TenantSchema>;
  writer: TenantWriter;
}

async function openFixture(): Promise<KernelFixture> {
  const directory = await makeTempDir("telephone-memory-extraction-kernel-");
  directories.push(directory);
  const db = await openTenantDatabase(`file:${join(directory, "owner.db")}`);
  await migrateTenant(db);
  await claimTenantIdentity(db, TENANT_ID, DATABASE_NAME);
  const writer = new TenantWriter(db);
  writers.push(writer);
  return { db, writer };
}

function fakeTransport(
  candidates: r<readonly unknown[]>,
  requestBodies: wr<unknown[]>,
): OpenAIRequest {
  let responseIndex = 0;
  return async (url: r<string>, options: re<RequestInit>) => {
    expect(url).toBe("https://api.openai.com/v1/responses");
    if (typeof options.body !== "string") {
      throw new Error("Expected serialized synthetic request");
    }
    requestBodies.push(JSON.parse(options.body));
    const candidateValue = candidates[responseIndex];
    if (responseIndex >= candidates.length) {
      throw new Error("Synthetic response was not configured");
    }
    responseIndex++;
    return new Response(
      JSON.stringify({
        object: "response",
        model: "gpt-6-luna",
        status: "completed",
        output: [
          {
            type: "message",
            role: "assistant",
            status: "completed",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({ candidate: candidateValue }),
              },
            ],
          },
        ],
        usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
}

function sourceRef(messageId: string): SourceMessageRef {
  return {
    chat: CHAT,
    messageId,
    revisionId: `revision-${messageId}`,
  };
}

async function admitSource(
  fixture: r<KernelFixture>,
  sourceRefId: string,
  messageId: string,
  occurredAt: string,
): Promise<SourceMessageRef> {
  const source = sourceRef(messageId);
  const change: ConditionalSourceChange = {
    kind: "upsert",
    operationId: `operation-${messageId}`,
    tenantId: TENANT_ID,
    connectionId: CONNECTION_ID,
    workerFence: 0,
    source,
    sourceRefId,
    expectedParentGeneration: 0,
    expectedPartSourceRefId: null,
    observedAt: occurredAt,
    originalMessageAt: occurredAt,
  };
  expect(await fixture.writer.commitSourceChange(change)).toMatchObject({
    kind: "committed",
    parentGeneration: 1,
    sourceRefId,
  });
  return source;
}

function makeJob(
  sourceRefId: string,
  source: r<SourceMessageRef>,
  sourceStartAt: string,
  sourceEndAt: string,
  occurredAt: string,
  supersedableMemories: r<MemoryCandidateJob["supersedableMemories"]> = [],
  admittedCalendarEntries: r<
    MemoryCandidateJob["admittedCalendarEntries"]
  > = [],
): MemoryCandidateJob {
  return {
    connectionId: CONNECTION_ID,
    chat: source.chat,
    sourceStartAt,
    sourceEndAt,
    admittedEvidence: [
      {
        sourceRefId,
        connectionId: CONNECTION_ID,
        chat: source.chat,
        occurredAt,
        primary: true,
      },
    ],
    supersedableMemories,
    admittedCalendarEntries,
  };
}

function extractionMaterial(
  job: r<MemoryCandidateJob>,
  normalizedText: string,
  memories: r<MemoryExtractionMaterial["memories"]> = [],
  calendarEntries: r<MemoryExtractionMaterial["calendarEntries"]> = [],
): MemoryExtractionMaterial {
  return {
    completeForJob: true,
    sources: job.admittedEvidence.map(
      (evidence: r<MemoryCandidateJob["admittedEvidence"][number]>) => ({
        ...evidence,
        normalizedText,
      }),
    ),
    memories: memories.map(
      (memory: r<MemoryExtractionMaterial["memories"][number]>) => ({
        ...memory,
        chat: { ...memory.chat },
        sourceRefIds: [...memory.sourceRefIds],
        calendarHeadIds: [...memory.calendarHeadIds],
      }),
    ),
    calendarEntries: calendarEntries.map(
      (entry: r<MemoryExtractionMaterial["calendarEntries"][number]>) => ({
        ...entry,
        chat: { ...entry.chat },
        value: { ...entry.value },
      }),
    ),
  };
}

function requestPacket(requestBodies: r<unknown[]>, index: number): unknown {
  const request = requestBodies[index];
  if (typeof request !== "object" || request === null || !("input" in request))
    throw new Error("Missing captured request input");
  const input = request.input;
  if (!Array.isArray(input) || input.length !== 2)
    throw new Error("Unexpected captured request messages");
  const user = input[1];
  if (typeof user !== "object" || user === null || !("content" in user))
    throw new Error("Missing captured user packet");
  if (typeof user.content !== "string")
    throw new Error("Expected serialized packet content");
  return JSON.parse(user.content);
}

function previousCandidateValue(
  entry: r<CalendarHistoryEntry>,
): MemoryExtractionMaterial["calendarEntries"][number]["value"] {
  switch (entry.value.kind) {
    case "date":
      return {
        kind: "date",
        previousEntryId: entry.previousEntryId,
        fromDate: entry.value.fromDate,
        toDate: entry.value.toDate,
      };
    case "instant":
    case "range":
      return {
        kind: entry.value.kind,
        previousEntryId: entry.previousEntryId,
        fromAt: entry.value.fromAt,
        toAt: entry.value.toAt,
        timeZone: entry.value.timeZone,
        timeZoneSourceRefId: entry.value.timeZoneSourceRefId,
      };
    case "cancel":
      if (entry.previousEntryId === null)
        throw new Error("Cancellation history must have a predecessor");
      return {
        kind: "cancel",
        previousEntryId: entry.previousEntryId,
      };
  }
}

async function durableState(db: r<Kysely<TenantSchema>>) {
  return {
    memories: await db
      .selectFrom("memory_events")
      .selectAll()
      .orderBy("id")
      .execute(),
    citations: await db
      .selectFrom("memory_citations")
      .selectAll()
      .orderBy("memory_id")
      .orderBy("source_ref_id")
      .execute(),
    active: await db
      .selectFrom("memory_active")
      .selectAll()
      .orderBy("memory_id")
      .execute(),
    supersessions: await db
      .selectFrom("memory_supersessions")
      .selectAll()
      .orderBy("old_memory_id")
      .execute(),
    calendar: await db
      .selectFrom("calendar_entries")
      .selectAll()
      .orderBy("id")
      .execute(),
    receipts: await db
      .selectFrom("processing_receipts")
      .selectAll()
      .orderBy("job_key")
      .execute(),
  };
}

function candidateOrThrow(
  result: r<Awaited<ReturnType<typeof extractOpenAIMemory>>>,
): r<
  Extract<
    Awaited<ReturnType<typeof extractOpenAIMemory>>,
    { kind: "candidate" }
  >
> {
  if (result.kind !== "candidate") {
    throw new Error(`Expected candidate, got ${result.kind}`);
  }
  return result;
}

function validInputOrThrow(
  candidate: r<MemoryExtractionCandidate>,
  job: r<MemoryCandidateJob>,
  metadata: r<MemoryCommitMetadata>,
) {
  const result = validateMemoryCandidate(candidate, job, metadata);
  if (result.kind !== "valid") {
    throw new Error(`Expected valid commit input, got ${result.reason}`);
  }
  return result.input;
}

test("persists date and timed roots, updates and cancels them, and replays without another extraction", async () => {
  const fixture = await openFixture();
  const requestBodies: unknown[] = [];
  const rootSource = await admitSource(
    fixture,
    "source-root",
    "message-root",
    "2026-09-30T01:00:00.000Z",
  );
  const rootJob = makeJob(
    "source-root",
    rootSource,
    "2026-09-30T00:00:00.000Z",
    "2026-10-01T00:00:00.000Z",
    "2026-09-30T01:00:00.000Z",
  );
  const rootCandidate: MemoryExtractionCandidate = {
    content:
      "The workshop is on 2026-10-05 from 10:00 to 11:00 UTC+08:00. Registration is on 2026-10-04; no time is specified.",
    sourceRefIds: ["source-root"],
    supersedesIds: [],
    calendar: [
      {
        kind: "range",
        previousEntryId: null,
        fromAt: "2026-10-05T02:00:00.000Z",
        toAt: "2026-10-05T03:00:00.000Z",
        timeZone: "+08:00",
        timeZoneSourceRefId: "source-root",
      },
      {
        kind: "date",
        previousEntryId: null,
        fromDate: "2026-10-04",
        toDate: "2026-10-05",
      },
    ],
  };
  const updateCandidate: MemoryExtractionCandidate = {
    content:
      "The workshop moved to 2026-10-06 from 14:00 to 15:00 UTC+08:00. The 2026-10-04 registration event was cancelled.",
    sourceRefIds: ["source-update"],
    supersedesIds: ["memory-root"],
    calendar: [
      {
        kind: "range",
        previousEntryId: "calendar-root-0",
        fromAt: "2026-10-06T06:00:00.000Z",
        toAt: "2026-10-06T07:00:00.000Z",
        timeZone: "+08:00",
        timeZoneSourceRefId: "source-update",
      },
      { kind: "cancel", previousEntryId: "calendar-root-1" },
    ],
  };
  const rootAdmission = admitMemoryExtractionPacket(
    rootJob,
    extractionMaterial(
      rootJob,
      "The workshop is on 2026-10-05 from 10:00 to 11:00 UTC+08:00. Registration is on 2026-10-04; no time is specified.",
    ),
  );
  if (rootAdmission.kind !== "ready")
    throw new Error(`Root packet rejected: ${rootAdmission.reason}`);
  const request = fakeTransport(
    [rootCandidate, updateCandidate],
    requestBodies,
  );
  const rootExtracted = candidateOrThrow(
    await extractOpenAIMemory(
      rootAdmission.packet,
      "synthetic-key",
      performance.now() + EXTRACTION_DEADLINE_MS,
      request,
    ),
  );
  expect(rootExtracted.job).toEqual(rootAdmission.packet.job);
  const rootCalendarIds = rootExtracted.candidate.calendar.map(
    (
      _entry: r<MemoryExtractionCandidate["calendar"][number]>,
      index: r<number>,
    ) => `calendar-root-${index}`,
  );
  const rootInput = validInputOrThrow(
    rootExtracted.candidate,
    rootExtracted.job,
    {
      jobKey: "job-root",
      receiptId: "receipt-root",
      fundingGroupId: "synthetic-group",
      workerFence: 0,
      memoryId: "memory-root",
      calendarEntryIds: rootCalendarIds,
      recordedAt: "2026-09-30T01:05:00.000Z",
      extractionVersion: rootExtracted.promptVersion,
    },
  );
  expect(await fixture.writer.commitMemory(rootInput)).toEqual({
    kind: "committed",
    receiptId: "receipt-root",
  });
  const rootProjection = requestPacket(requestBodies, 0);
  expect(rootProjection).toMatchObject({
    sources: [
      {
        sourceRefId: "source-root",
        primary: true,
        normalizedText:
          "The workshop is on 2026-10-05 from 10:00 to 11:00 UTC+08:00. Registration is on 2026-10-04; no time is specified.",
      },
    ],
    memories: [],
    calendarEntries: [],
  });

  const persistedRoot = await fixture.db
    .selectFrom("memory_events")
    .selectAll()
    .where("id", "=", "memory-root")
    .executeTakeFirst();
  if (persistedRoot === undefined)
    throw new Error("Root memory was not persisted");
  const rootCitations = await fixture.db
    .selectFrom("memory_citations")
    .select("source_ref_id")
    .where("memory_id", "=", persistedRoot.id)
    .orderBy("source_ref_id")
    .execute();
  const rootHistory = await readOwnerCalendarHistory(
    fixture.db,
    CONNECTION_ID,
    CHAT,
    10,
  );
  if (rootHistory.kind !== "page")
    throw new Error("Root calendar history did not fit one page");
  expect(rootHistory.entries).toHaveLength(2);
  expect(
    rootHistory.entries.every(
      (entry: r<CalendarHistoryEntry>) => entry.status.head,
    ),
  ).toBe(true);
  expect(
    rootHistory.entries.every(
      (entry: r<CalendarHistoryEntry>) => entry.memoryId === "memory-root",
    ),
  ).toBe(true);
  expect(
    rootHistory.entries.every(
      (entry: r<CalendarHistoryEntry>) => entry.status.evidenceCurrent,
    ),
  ).toBe(true);
  expect(
    rootHistory.entries.every(
      (entry: r<CalendarHistoryEntry>) =>
        entry.citations.length === 1 &&
        entry.citations[0]?.sourceRefId === "source-root" &&
        entry.citations[0].current,
    ),
  ).toBe(true);
  const rootHeads = rootHistory.entries.map(
    (entry: r<CalendarHistoryEntry>) => ({
      id: entry.id,
      memoryId: entry.memoryId,
      connectionId: CONNECTION_ID,
      chat: CHAT,
    }),
  );
  const currentRootHeadIds = rootHistory.entries
    .filter((entry: r<CalendarHistoryEntry>) => entry.status.head)
    .map((entry: r<CalendarHistoryEntry>) => entry.id)
    .sort();
  const priorRootMemory: MemoryExtractionMaterial["memories"][number] = {
    id: persistedRoot.id,
    connectionId: persistedRoot.connection_id,
    chat: CHAT,
    content: persistedRoot.content,
    recordedAt: persistedRoot.recorded_at,
    sourceStartAt: persistedRoot.source_start_at,
    sourceEndAt: persistedRoot.source_end_at,
    extractionVersion: persistedRoot.extraction_version,
    sourceRefIds: rootCitations.map(
      (citation: r<(typeof rootCitations)[number]>) => citation.source_ref_id,
    ),
    superseded: rootHistory.entries.some(
      (entry: r<CalendarHistoryEntry>) => entry.status.memorySuperseded,
    ),
    sourceInvalid: rootHistory.entries.some(
      (entry: r<CalendarHistoryEntry>) => entry.status.memorySourceInvalid,
    ),
    calendarHeadIds: [...currentRootHeadIds],
  };
  expect(priorRootMemory).toMatchObject({
    id: "memory-root",
    sourceRefIds: ["source-root"],
    superseded: false,
    sourceInvalid: false,
    calendarHeadIds: ["calendar-root-0", "calendar-root-1"],
  });
  const rootPriorEntries: MemoryExtractionMaterial["calendarEntries"] =
    rootHistory.entries.map((entry: r<CalendarHistoryEntry>) => ({
      id: entry.id,
      memoryId: entry.memoryId,
      connectionId: CONNECTION_ID,
      chat: CHAT,
      value: previousCandidateValue(entry),
    }));

  const updateSource = await admitSource(
    fixture,
    "source-update",
    "message-update",
    "2026-10-01T01:00:00.000Z",
  );
  const updateJob = makeJob(
    "source-update",
    updateSource,
    "2026-10-01T00:00:00.000Z",
    "2026-10-02T00:00:00.000Z",
    "2026-10-01T01:00:00.000Z",
    [
      {
        id: persistedRoot.id,
        connectionId: persistedRoot.connection_id,
        chat: CHAT,
      },
    ],
    rootHeads,
  );
  const updateText =
    "The workshop has moved to 2026-10-06 from 14:00 to 15:00 UTC+08:00. The registration event on 2026-10-04 is cancelled.";
  const updateAdmission = admitMemoryExtractionPacket(
    updateJob,
    extractionMaterial(
      updateJob,
      updateText,
      [priorRootMemory],
      rootPriorEntries,
    ),
  );
  if (updateAdmission.kind !== "ready")
    throw new Error(`Update packet rejected: ${updateAdmission.reason}`);
  const updateExtracted = candidateOrThrow(
    await extractOpenAIMemory(
      updateAdmission.packet,
      "synthetic-key",
      performance.now() + EXTRACTION_DEADLINE_MS,
      request,
    ),
  );
  const updatePacketProjection = requestPacket(requestBodies, 1);
  expect(updatePacketProjection).toMatchObject({
    sources: [
      {
        sourceRefId: "source-update",
        primary: true,
        normalizedText: updateText,
      },
    ],
    memories: [
      {
        id: "memory-root",
        sourceRefIds: ["source-root"],
        superseded: false,
        sourceInvalid: false,
        calendarHeadIds: ["calendar-root-0", "calendar-root-1"],
      },
    ],
    calendarEntries: [
      {
        id: "calendar-root-1",
        memoryId: "memory-root",
        value: {
          kind: "date",
          previousEntryId: null,
          fromDate: "2026-10-04",
          toDate: "2026-10-05",
        },
      },
      {
        id: "calendar-root-0",
        memoryId: "memory-root",
        value: {
          kind: "range",
          previousEntryId: null,
          fromAt: "2026-10-05T02:00:00.000Z",
          toAt: "2026-10-05T03:00:00.000Z",
          timeZone: "+08:00",
          timeZoneSourceRefId: "source-root",
        },
      },
    ],
  });
  const updateCalendarIds = updateExtracted.candidate.calendar.map(
    (
      _entry: r<MemoryExtractionCandidate["calendar"][number]>,
      index: r<number>,
    ) => `calendar-update-${index}`,
  );
  const updateInput = validInputOrThrow(
    updateExtracted.candidate,
    updateExtracted.job,
    {
      jobKey: "job-update",
      receiptId: "receipt-update",
      fundingGroupId: "synthetic-group",
      workerFence: 0,
      memoryId: "memory-update",
      calendarEntryIds: updateCalendarIds,
      recordedAt: "2026-10-01T01:05:00.000Z",
      extractionVersion: updateExtracted.promptVersion,
    },
  );
  expect(await fixture.writer.commitMemory(updateInput)).toEqual({
    kind: "committed",
    receiptId: "receipt-update",
  });
  expect(requestBodies).toHaveLength(2);

  const persistedMemories = await fixture.db
    .selectFrom("memory_events")
    .select([
      "id",
      "content",
      "recorded_at",
      "source_start_at",
      "source_end_at",
      "extraction_version",
    ])
    .orderBy("id")
    .execute();
  expect(persistedMemories).toEqual([
    {
      id: "memory-root",
      content: rootCandidate.content,
      recorded_at: "2026-09-30T01:05:00.000Z",
      source_start_at: "2026-09-30T00:00:00.000Z",
      source_end_at: "2026-10-01T00:00:00.000Z",
      extraction_version: "memory-extraction-v2",
    },
    {
      id: "memory-update",
      content: updateCandidate.content,
      recorded_at: "2026-10-01T01:05:00.000Z",
      source_start_at: "2026-10-01T00:00:00.000Z",
      source_end_at: "2026-10-02T00:00:00.000Z",
      extraction_version: "memory-extraction-v2",
    },
  ]);
  expect(
    await fixture.db
      .selectFrom("memory_citations")
      .selectAll()
      .orderBy("memory_id")
      .execute(),
  ).toEqual([
    { memory_id: "memory-root", source_ref_id: "source-root" },
    { memory_id: "memory-update", source_ref_id: "source-update" },
  ]);
  expect(
    await fixture.db.selectFrom("memory_supersessions").selectAll().execute(),
  ).toEqual([{ old_memory_id: "memory-root", new_memory_id: "memory-update" }]);
  expect(
    await fixture.db
      .selectFrom("calendar_entries")
      .select([
        "id",
        "memory_id",
        "previous_entry_id",
        "kind",
        "from_at",
        "to_at",
        "from_date",
        "to_date",
        "time_zone",
        "time_zone_source_ref_id",
      ])
      .orderBy("id")
      .execute(),
  ).toEqual([
    {
      id: "calendar-root-0",
      memory_id: "memory-root",
      previous_entry_id: null,
      kind: "range",
      from_at: "2026-10-05T02:00:00.000Z",
      to_at: "2026-10-05T03:00:00.000Z",
      from_date: null,
      to_date: null,
      time_zone: "+08:00",
      time_zone_source_ref_id: "source-root",
    },
    {
      id: "calendar-root-1",
      memory_id: "memory-root",
      previous_entry_id: null,
      kind: "date",
      from_at: null,
      to_at: null,
      from_date: "2026-10-04",
      to_date: "2026-10-05",
      time_zone: null,
      time_zone_source_ref_id: null,
    },
    {
      id: "calendar-update-0",
      memory_id: "memory-update",
      previous_entry_id: "calendar-root-0",
      kind: "range",
      from_at: "2026-10-06T06:00:00.000Z",
      to_at: "2026-10-06T07:00:00.000Z",
      from_date: null,
      to_date: null,
      time_zone: "+08:00",
      time_zone_source_ref_id: "source-update",
    },
    {
      id: "calendar-update-1",
      memory_id: "memory-update",
      previous_entry_id: "calendar-root-1",
      kind: "cancel",
      from_at: null,
      to_at: null,
      from_date: null,
      to_date: null,
      time_zone: null,
      time_zone_source_ref_id: null,
    },
  ]);
  expect(
    await fixture.db
      .selectFrom("processing_receipts")
      .select([
        "job_key",
        "receipt_id",
        "funding_group_id",
        "worker_fence",
        "memory_id",
        "committed_at",
      ])
      .orderBy("job_key")
      .execute(),
  ).toEqual([
    {
      job_key: "job-root",
      receipt_id: "receipt-root",
      funding_group_id: "synthetic-group",
      worker_fence: 0,
      memory_id: "memory-root",
      committed_at: "2026-09-30T01:05:00.000Z",
    },
    {
      job_key: "job-update",
      receipt_id: "receipt-update",
      funding_group_id: "synthetic-group",
      worker_fence: 0,
      memory_id: "memory-update",
      committed_at: "2026-10-01T01:05:00.000Z",
    },
  ]);

  const activeMemories = await readOwnerActiveMemories(fixture.db, CHAT, 10);
  expect(activeMemories.memories).toEqual([
    {
      id: "memory-update",
      content: updateCandidate.content,
      recordedAt: "2026-10-01T01:05:00.000Z",
      sourceStartAt: "2026-10-01T00:00:00.000Z",
      sourceEndAt: "2026-10-02T00:00:00.000Z",
      extractionVersion: "memory-extraction-v2",
      sourceRefIds: ["source-update"],
    },
  ]);
  const oldTimedWindow: CalendarWindow = {
    kind: "timed",
    fromAt: "2026-10-05T02:00:00.000Z",
    toAt: "2026-10-05T03:00:00.000Z",
  };
  const oldTimed = await readOwnerActiveCalendar(
    fixture.db,
    CONNECTION_ID,
    CHAT,
    oldTimedWindow,
    10,
  );
  expect(oldTimed.kind).toBe("page");
  if (oldTimed.kind !== "page") throw new Error("Old timed page was too large");
  expect(oldTimed.entries).toEqual([]);
  const oldDate = await readOwnerActiveCalendar(
    fixture.db,
    CONNECTION_ID,
    CHAT,
    { kind: "date", fromDate: "2026-10-04", toDate: "2026-10-05" },
    10,
  );
  expect(oldDate.kind).toBe("page");
  if (oldDate.kind !== "page") throw new Error("Old date page was too large");
  expect(oldDate.entries).toEqual([]);
  const movedWorkshop = await readOwnerActiveCalendar(
    fixture.db,
    CONNECTION_ID,
    CHAT,
    {
      kind: "timed",
      fromAt: "2026-10-06T06:00:00.000Z",
      toAt: "2026-10-06T07:00:00.000Z",
    },
    10,
  );
  expect(movedWorkshop.kind).toBe("page");
  if (movedWorkshop.kind !== "page")
    throw new Error("Updated timed page was too large");
  expect(movedWorkshop.entries).toEqual([
    {
      id: "calendar-update-0",
      memoryId: "memory-update",
      previousEntryId: "calendar-root-0",
      value: {
        kind: "range",
        fromAt: "2026-10-06T06:00:00.000Z",
        toAt: "2026-10-06T07:00:00.000Z",
        timeZone: "+08:00",
        timeZoneSourceRefId: "source-update",
      },
      citations: ["source-update"],
    },
  ]);
  const finalHistory = await readOwnerCalendarHistory(
    fixture.db,
    CONNECTION_ID,
    CHAT,
    10,
  );
  if (finalHistory.kind !== "page")
    throw new Error("Calendar history did not fit one page");
  expect(finalHistory.entries).toHaveLength(4);
  const finalById = new Map(
    finalHistory.entries.map((entry: r<CalendarHistoryEntry>) => [
      entry.id,
      entry,
    ]),
  );
  expect(finalById.get("calendar-root-0")).toMatchObject({
    memoryId: "memory-root",
    previousEntryId: null,
    successorEntryId: "calendar-update-0",
    value: {
      kind: "range",
      fromAt: "2026-10-05T02:00:00.000Z",
      toAt: "2026-10-05T03:00:00.000Z",
    },
    citations: [{ sourceRefId: "source-root", current: true }],
    status: {
      head: false,
      replaced: true,
      memorySuperseded: true,
      memorySourceInvalid: false,
      evidenceCurrent: true,
    },
  });
  expect(finalById.get("calendar-root-1")).toMatchObject({
    memoryId: "memory-root",
    successorEntryId: "calendar-update-1",
    value: { kind: "date", fromDate: "2026-10-04", toDate: "2026-10-05" },
    status: {
      head: false,
      replaced: true,
      memorySuperseded: true,
      memorySourceInvalid: false,
      evidenceCurrent: true,
    },
  });
  expect(finalById.get("calendar-update-0")).toMatchObject({
    memoryId: "memory-update",
    previousEntryId: "calendar-root-0",
    successorEntryId: null,
    citations: [{ sourceRefId: "source-update", current: true }],
    status: {
      head: true,
      replaced: false,
      cancelled: false,
      memorySuperseded: false,
      memorySourceInvalid: false,
      evidenceCurrent: true,
    },
  });
  expect(finalById.get("calendar-update-1")).toMatchObject({
    memoryId: "memory-update",
    previousEntryId: "calendar-root-1",
    successorEntryId: null,
    value: { kind: "cancel" },
    citations: [{ sourceRefId: "source-update", current: true }],
    status: {
      head: true,
      cancelled: true,
      memorySuperseded: false,
      memorySourceInvalid: false,
      evidenceCurrent: true,
    },
  });

  const beforeReplay = await durableState(fixture.db);
  const replayCalendarIds = updateExtracted.candidate.calendar.map(
    (
      _entry: r<MemoryExtractionCandidate["calendar"][number]>,
      index: r<number>,
    ) => `calendar-replay-${index}`,
  );
  const replayInput = validInputOrThrow(
    updateExtracted.candidate,
    updateExtracted.job,
    {
      jobKey: "job-update",
      receiptId: "receipt-update-replay",
      fundingGroupId: "synthetic-group",
      workerFence: 0,
      memoryId: "memory-update-replay",
      calendarEntryIds: replayCalendarIds,
      recordedAt: "2026-10-01T01:06:00.000Z",
      extractionVersion: updateExtracted.promptVersion,
    },
  );
  expect(await fixture.writer.commitMemory(replayInput)).toEqual({
    kind: "duplicate",
    receiptId: "receipt-update",
  });
  expect(await durableState(fixture.db)).toEqual(beforeReplay);
  expect(requestBodies).toHaveLength(2);
});

test("explicit null yields no committable result or extraction receipt", async () => {
  const fixture = await openFixture();
  const source = await admitSource(
    fixture,
    "source-null",
    "message-null",
    "2026-09-30T01:00:00.000Z",
  );
  const job = makeJob(
    "source-null",
    source,
    "2026-09-30T00:00:00.000Z",
    "2026-10-01T00:00:00.000Z",
    "2026-09-30T01:00:00.000Z",
  );
  const admission = admitMemoryExtractionPacket(
    job,
    extractionMaterial(job, "No supported memory is present."),
  );
  if (admission.kind !== "ready")
    throw new Error(`Null packet rejected: ${admission.reason}`);
  const requestBodies: unknown[] = [];
  const before = await durableState(fixture.db);
  const result = await extractOpenAIMemory(
    admission.packet,
    "synthetic-key",
    performance.now() + EXTRACTION_DEADLINE_MS,
    fakeTransport([null], requestBodies),
  );
  expect(result.kind).toBe("no_candidate");
  if (result.kind !== "no_candidate")
    throw new Error(`Expected no_candidate, got ${result.kind}`);
  expect(result.job).toEqual(admission.packet.job);
  expect(result.usage).toEqual({
    kind: "known",
    inputTokens: 100,
    outputTokens: 20,
    totalTokens: 120,
  });
  expect("candidate" in result).toBe(false);
  expect("input" in result).toBe(false);
  expect(requestBodies).toHaveLength(1);
  expect(await durableState(fixture.db)).toEqual(before);
  expect(
    await fixture.db
      .selectFrom("source_refs")
      .select(["id", "status", "observed_at"])
      .where("id", "=", "source-null")
      .execute(),
  ).toEqual([
    {
      id: "source-null",
      status: "present",
      observed_at: "2026-09-30T01:00:00.000Z",
    },
  ]);
  expect(
    await fixture.db.selectFrom("source_heads").selectAll().execute(),
  ).toEqual([
    {
      message_key: sourcePartKey(source),
      current_source_ref_id: "source-null",
    },
  ]);
  expect(
    await fixture.db
      .selectFrom("source_parent_heads")
      .select(["status", "generation", "original_message_at"])
      .where("parent_key", "=", sourceParentKey(source))
      .executeTakeFirst(),
  ).toEqual({
    status: "active",
    generation: 1,
    original_message_at: "2026-09-30T01:00:00.000Z",
  });

  const prepared = prepareNoMemoryCommit(admission.packet, result, {
    jobKey: "job-null",
    receiptId: "receipt-null",
    fundingGroupId: "synthetic-group",
    workerFence: 0,
    extractionVersion: "memory-extraction-v1",
    completedAt: "2026-09-30T01:05:00.000Z",
  });
  if (prepared.kind !== "ready")
    throw new Error(`No-candidate receipt rejected: ${prepared.reason}`);
  expect(await fixture.writer.commitNoMemory(prepared.input)).toEqual({
    kind: "committed",
    receiptId: "receipt-null",
  });
  const afterCommit = await durableState(fixture.db);
  expect(afterCommit.memories).toEqual(before.memories);
  expect(afterCommit.citations).toEqual(before.citations);
  expect(afterCommit.active).toEqual(before.active);
  expect(afterCommit.supersessions).toEqual(before.supersessions);
  expect(afterCommit.calendar).toEqual(before.calendar);
  expect(afterCommit.receipts).toHaveLength(1);
  expect(afterCommit.receipts[0]).toMatchObject({
    job_key: "job-null",
    receipt_id: "receipt-null",
    outcome: "no_candidate",
    memory_id: null,
    committed_at: "2026-09-30T01:05:00.000Z",
  });
});

test("a source deletion after extraction refuses the candidate without partial derived state", async () => {
  const fixture = await openFixture();
  const source = await admitSource(
    fixture,
    "source-stale",
    "message-stale",
    "2026-09-30T01:00:00.000Z",
  );
  const job = makeJob(
    "source-stale",
    source,
    "2026-09-30T00:00:00.000Z",
    "2026-10-01T00:00:00.000Z",
    "2026-09-30T01:00:00.000Z",
  );
  const candidate: MemoryExtractionCandidate = {
    content: "The workshop is on 2026-10-05.",
    sourceRefIds: ["source-stale"],
    supersedesIds: [],
    calendar: [
      {
        kind: "date",
        previousEntryId: null,
        fromDate: "2026-10-05",
        toDate: "2026-10-06",
      },
    ],
  };
  const admission = admitMemoryExtractionPacket(
    job,
    extractionMaterial(job, "The workshop is on 2026-10-05."),
  );
  if (admission.kind !== "ready")
    throw new Error(`Stale packet rejected: ${admission.reason}`);
  const requestBodies: unknown[] = [];
  const extracted = candidateOrThrow(
    await extractOpenAIMemory(
      admission.packet,
      "synthetic-key",
      performance.now() + EXTRACTION_DEADLINE_MS,
      fakeTransport([candidate], requestBodies),
    ),
  );
  const calendarEntryIds = extracted.candidate.calendar.map(
    (
      _entry: r<MemoryExtractionCandidate["calendar"][number]>,
      index: r<number>,
    ) => `calendar-stale-${index}`,
  );
  const input = validInputOrThrow(extracted.candidate, extracted.job, {
    jobKey: "job-stale",
    receiptId: "receipt-stale",
    fundingGroupId: "synthetic-group",
    workerFence: 0,
    memoryId: "memory-stale",
    calendarEntryIds,
    recordedAt: "2026-09-30T01:05:00.000Z",
    extractionVersion: extracted.promptVersion,
  });
  const deletion: ConditionalSourceChange = {
    kind: "delete_message",
    operationId: "operation-delete-stale",
    tenantId: TENANT_ID,
    connectionId: CONNECTION_ID,
    workerFence: 0,
    source,
    expectedParentGeneration: 1,
    observedAt: "2026-09-30T01:06:00.000Z",
  };
  expect(await fixture.writer.commitSourceChange(deletion)).toMatchObject({
    kind: "committed",
    parentGeneration: 2,
    sourceRefId: null,
  });
  expect(await fixture.writer.commitMemory(input)).toEqual({
    kind: "stale_source",
  });
  expect(requestBodies).toHaveLength(1);
  expect(
    await fixture.db
      .selectFrom("source_parent_heads")
      .select(["status", "generation"])
      .where("parent_key", "=", sourceParentKey(source))
      .executeTakeFirst(),
  ).toEqual({ status: "deleted", generation: 2 });
  expect(
    await fixture.db
      .selectFrom("source_change_intents")
      .select(["id", "kind", "parent_generation"])
      .where("id", "=", "operation-delete-stale")
      .executeTakeFirst(),
  ).toEqual({
    id: "operation-delete-stale",
    kind: "delete_message",
    parent_generation: 2,
  });
  expect(await durableState(fixture.db)).toEqual({
    memories: [],
    citations: [],
    active: [],
    supersessions: [],
    calendar: [],
    receipts: [],
  });
  expect(await readOwnerActiveMemories(fixture.db, CHAT, 10)).toMatchObject({
    memories: [],
    next: null,
  });
  const active = await readOwnerActiveCalendar(
    fixture.db,
    CONNECTION_ID,
    CHAT,
    { kind: "date", fromDate: "2026-10-05", toDate: "2026-10-06" },
    10,
  );
  expect(active.kind).toBe("page");
  if (active.kind !== "page")
    throw new Error("Stale active calendar was too large");
  expect(active.entries).toEqual([]);
  const history = await readOwnerCalendarHistory(
    fixture.db,
    CONNECTION_ID,
    CHAT,
    10,
  );
  expect(history.kind).toBe("page");
  if (history.kind !== "page") throw new Error("Stale history was too large");
  expect(history.entries).toEqual([]);
});
