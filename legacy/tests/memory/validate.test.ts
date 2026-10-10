import { expect, test } from "bun:test";
import type { MemoryExtractionCandidate } from "@telephone/contracts/memory";
import {
  validateMemoryCandidate,
  validateMemoryExtractionCandidate,
  type MemoryCandidateJob,
  type MemoryCommitMetadata,
} from "../../packages/memory/src/validate.js";

const chat = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
} as const;
const job: MemoryCandidateJob = {
  connectionId: "connection-a",
  chat,
  sourceStartAt: "2026-09-29T00:00:00.000Z",
  sourceEndAt: "2026-09-30T00:00:00.000Z",
  admittedEvidence: [
    {
      sourceRefId: "primary-a",
      connectionId: "connection-a",
      chat,
      occurredAt: "2026-09-29T23:59:59.999Z",
      primary: true,
    },
    {
      sourceRefId: "context-a",
      connectionId: "connection-a",
      chat,
      occurredAt: "2026-09-28T00:00:00.000Z",
      primary: false,
    },
    {
      sourceRefId: "foreign-a",
      connectionId: "connection-a",
      chat: { ...chat, conversationId: "chat-b" },
      occurredAt: "2026-09-29T12:00:00.000Z",
      primary: true,
    },
  ],
  supersedableMemories: [
    { id: "old-a", connectionId: "connection-a", chat },
    {
      id: "old-foreign",
      connectionId: "connection-a",
      chat: { ...chat, conversationId: "chat-b" },
    },
  ],
  admittedCalendarEntries: [
    {
      id: "calendar-old",
      memoryId: "old-a",
      connectionId: "connection-a",
      chat,
    },
    {
      id: "calendar-foreign",
      memoryId: "old-foreign",
      connectionId: "connection-a",
      chat: { ...chat, conversationId: "chat-b" },
    },
  ],
};
const metadata: MemoryCommitMetadata = {
  jobKey: "job-a",
  receiptId: "receipt-a",
  fundingGroupId: "group-a",
  workerFence: 0,
  memoryId: "memory-a",
  calendarEntryIds: ["calendar-a"],
  recordedAt: "2026-09-30T00:00:00.000Z",
  extractionVersion: "synthetic-v1",
};
const candidate: MemoryExtractionCandidate = {
  content: "The appointment is on 2026-10-05",
  sourceRefIds: ["primary-a", "context-a"],
  supersedesIds: ["old-a"],
  calendar: [
    {
      kind: "date",
      previousEntryId: null,
      fromDate: "2026-10-05",
      toDate: "2026-10-06",
    },
  ],
};

test("candidate admits primary evidence and keeps calendar dates distinct from trusted source bounds", () => {
  const result = validateMemoryCandidate(candidate, job, metadata);
  expect(result.kind).toBe("valid");
  if (result.kind !== "valid") throw new Error("Expected valid candidate");
  expect(result.input.sourceRefIds).toEqual(["primary-a", "context-a"]);
  expect(result.input.memory.sourceStartAt).toBe(job.sourceStartAt);
  expect(result.input.memory.sourceEndAt).toBe(job.sourceEndAt);
  expect(result.input.memory.connectionId).toBe(job.connectionId);
  const expectedValue = candidate.calendar[0];
  if (expectedValue === undefined) throw new Error("Missing calendar fixture");
  expect(result.input.calendarEntries).toEqual([
    { id: "calendar-a", value: expectedValue },
  ]);
  expect(result.input.sourceRefIds).not.toBe(candidate.sourceRefIds);
  expect(result.input.calendarEntries[0]?.value).not.toBe(
    candidate.calendar[0],
  );
  expect("effectiveAt" in result.input.memory).toBe(false);
});

test("metadata-free validation returns an owned candidate without generated commit IDs", () => {
  const mutable: MemoryExtractionCandidate = structuredClone(candidate);
  const result = validateMemoryExtractionCandidate(mutable, job);
  expect(result.kind).toBe("valid");
  if (result.kind !== "valid") throw new Error("Expected valid candidate");
  expect(Object.keys(result).sort()).toEqual(["candidate", "kind"]);
  expect(result.candidate).toEqual(candidate);
  expect(result.candidate).not.toBe(mutable);
  expect(result.candidate.sourceRefIds).not.toBe(mutable.sourceRefIds);
  expect(result.candidate.supersedesIds).not.toBe(mutable.supersedesIds);
  expect(result.candidate.calendar).not.toBe(mutable.calendar);
  expect(result.candidate.calendar[0]).not.toBe(mutable.calendar[0]);

  mutable.sourceRefIds[0] = "invented";
  mutable.supersedesIds.length = 0;
  const value = mutable.calendar[0];
  if (value?.kind === "date") value.fromDate = "2030-01-01";
  expect(result.candidate).toEqual(candidate);
  expect(Object.keys(result.candidate).sort()).toEqual([
    "calendar",
    "content",
    "sourceRefIds",
    "supersedesIds",
  ]);
});

test("metadata-free validation retains commit-validator evidence rules and unused foreign allowlists", () => {
  expect(validateMemoryExtractionCandidate(candidate, job).kind).toBe("valid");
  expect(
    validateMemoryExtractionCandidate(
      { ...candidate, sourceRefIds: ["invented"] },
      job,
    ),
  ).toEqual({ kind: "invalid", reason: "citation_not_admitted" });
  expect(
    validateMemoryExtractionCandidate(
      { ...candidate, sourceRefIds: ["context-a"] },
      job,
    ),
  ).toEqual({ kind: "invalid", reason: "no_primary_citation" });
  expect(
    validateMemoryExtractionCandidate(
      { ...candidate, supersedesIds: ["invented"] },
      job,
    ),
  ).toEqual({ kind: "invalid", reason: "invalid_supersession" });
  expect(
    validateMemoryExtractionCandidate(
      {
        ...candidate,
        calendar: [{ kind: "cancel", previousEntryId: "calendar-foreign" }],
      },
      job,
    ),
  ).toEqual({ kind: "invalid", reason: "calendar_not_admitted" });
});

test("commit validator keeps metadata and evidence failure precedence", () => {
  expect(
    validateMemoryCandidate({ ...candidate, content: " " }, job, {
      ...metadata,
      recordedAt: "not-an-instant",
    }),
  ).toEqual({ kind: "invalid", reason: "candidate_shape" });

  expect(
    validateMemoryCandidate(
      {
        ...candidate,
        sourceRefIds: ["invented"],
        supersedesIds: [metadata.memoryId],
      },
      job,
      metadata,
    ),
  ).toEqual({ kind: "invalid", reason: "citation_not_admitted" });

  expect(
    validateMemoryCandidate(
      {
        ...candidate,
        sourceRefIds: ["primary-a"],
        supersedesIds: [metadata.memoryId],
      },
      job,
      metadata,
    ),
  ).toEqual({ kind: "invalid", reason: "invalid_supersession" });

  expect(
    validateMemoryCandidate(
      {
        ...candidate,
        supersedesIds: ["old-foreign"],
        calendar: [{ kind: "cancel", previousEntryId: "invented-calendar" }],
      },
      job,
      { ...metadata, calendarEntryIds: ["calendar-a"] },
    ),
  ).toEqual({ kind: "invalid", reason: "invalid_supersession" });
});

test("candidate rejects invented, duplicate and foreign-chat citations", () => {
  for (const sourceRefIds of [
    ["primary-a", "invented"],
    ["primary-a", "foreign-a"],
  ]) {
    expect(
      validateMemoryCandidate({ ...candidate, sourceRefIds }, job, metadata),
    ).toEqual({ kind: "invalid", reason: "citation_not_admitted" });
  }
  expect(
    validateMemoryCandidate(
      { ...candidate, sourceRefIds: ["primary-a", "primary-a"] },
      job,
      metadata,
    ),
  ).toEqual({ kind: "invalid", reason: "candidate_shape" });
});

test("candidate needs known primary source time inside the half-open trusted interval", () => {
  expect(
    validateMemoryCandidate(
      { ...candidate, sourceRefIds: ["context-a"] },
      job,
      metadata,
    ),
  ).toEqual({ kind: "invalid", reason: "no_primary_citation" });
  const primary = job.admittedEvidence[0];
  if (primary === undefined) throw new Error("Missing fixture evidence");
  for (const occurredAt of [
    job.sourceEndAt,
    null,
    "2026-09-28T23:59:59.999Z",
  ]) {
    expect(
      validateMemoryCandidate(
        candidate,
        {
          ...job,
          admittedEvidence: [
            { ...primary, occurredAt },
            ...job.admittedEvidence.slice(1),
          ],
        },
        metadata,
      ),
    ).toEqual({ kind: "invalid", reason: "citation_not_admitted" });
  }
});

test("provider cannot choose scope, recorded time, source interval or effective date", () => {
  for (const forged of [
    { ...candidate, connectionId: "foreign" },
    { ...candidate, chat },
    { ...candidate, recordedAt: metadata.recordedAt },
    { ...candidate, sourceStartAt: job.sourceStartAt },
    { ...candidate, effectiveAt: "2026-10-05T00:00:00.000Z" },
  ])
    expect(validateMemoryCandidate(forged, job, metadata)).toEqual({
      kind: "invalid",
      reason: "candidate_shape",
    });
  expect(
    validateMemoryCandidate({ ...candidate, content: " " }, job, metadata),
  ).toEqual({ kind: "invalid", reason: "candidate_shape" });
  expect(() =>
    validateMemoryCandidate(
      candidate,
      { ...job, sourceEndAt: job.sourceStartAt },
      metadata,
    ),
  ).toThrow("Invalid memory job source interval");
});

test("calendar successors require admitted exact scope and explicit memory supersession", () => {
  const successor: MemoryExtractionCandidate = {
    ...candidate,
    calendar: [{ kind: "cancel", previousEntryId: "calendar-old" }],
  };
  expect(validateMemoryCandidate(successor, job, metadata).kind).toBe("valid");
  expect(
    validateMemoryCandidate({ ...successor, supersedesIds: [] }, job, metadata),
  ).toEqual({ kind: "invalid", reason: "calendar_not_admitted" });
  for (const previousEntryId of [
    "invented",
    "calendar-foreign",
    "calendar-a",
  ]) {
    expect(
      validateMemoryCandidate(
        { ...successor, calendar: [{ kind: "cancel", previousEntryId }] },
        job,
        metadata,
      ),
    ).toEqual({ kind: "invalid", reason: "calendar_not_admitted" });
  }
  const previous = job.admittedCalendarEntries[0];
  if (previous === undefined) throw new Error("Missing fixture predecessor");
  expect(
    validateMemoryCandidate(
      successor,
      {
        ...job,
        admittedCalendarEntries: [{ ...previous, connectionId: "foreign" }],
      },
      metadata,
    ),
  ).toEqual({ kind: "invalid", reason: "calendar_not_admitted" });
  expect(
    validateMemoryCandidate(
      { ...candidate, supersedesIds: ["old-foreign"] },
      job,
      metadata,
    ),
  ).toEqual({ kind: "invalid", reason: "invalid_supersession" });
});

test("timed values require cited zone evidence and server IDs pair only after parsing", () => {
  const timed: MemoryExtractionCandidate = {
    ...candidate,
    calendar: [
      {
        kind: "instant",
        previousEntryId: null,
        fromAt: "2026-10-05T06:00:00.000Z",
        toAt: "2026-10-05T06:00:00.000Z",
        timeZone: "+08:00",
        timeZoneSourceRefId: "context-a",
      },
    ],
  };
  expect(validateMemoryCandidate(timed, job, metadata).kind).toBe("valid");
  const value = timed.calendar[0];
  if (value === undefined) throw new Error("Missing fixture timed entry");
  expect(
    validateMemoryCandidate(
      { ...timed, calendar: [{ ...value, timeZoneSourceRefId: "invented" }] },
      job,
      metadata,
    ),
  ).toEqual({ kind: "invalid", reason: "candidate_shape" });
  expect(
    validateMemoryCandidate(timed, job, { ...metadata, calendarEntryIds: [] }),
  ).toEqual({ kind: "invalid", reason: "candidate_shape" });
});

test("validated commit owns candidate arrays and calendar values", () => {
  const mutable: MemoryExtractionCandidate = {
    ...candidate,
    sourceRefIds: [...candidate.sourceRefIds],
    supersedesIds: [...candidate.supersedesIds],
    calendar: [
      {
        kind: "date",
        previousEntryId: null,
        fromDate: "2026-10-05",
        toDate: "2026-10-06",
      },
    ],
  };
  const result = validateMemoryCandidate(mutable, job, metadata);
  if (result.kind !== "valid") throw new Error("Expected valid candidate");
  mutable.sourceRefIds[0] = "foreign-a";
  mutable.supersedesIds.length = 0;
  const value = mutable.calendar[0];
  if (value?.kind === "date") value.fromDate = "2026-10-04";
  expect(result.input.sourceRefIds[0]).toBe("primary-a");
  expect(result.input.supersedesIds).toEqual(["old-a"]);
  expect(result.input.calendarEntries[0]?.value).toEqual(candidate.calendar[0]);
});
