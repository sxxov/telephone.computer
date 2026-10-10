import { expect, test } from "bun:test";
import {
  MAX_EXTRACTION_PACKET_BYTES,
  MAX_EXTRACTION_CALENDAR_HEADS,
  MAX_EXTRACTION_SOURCE_TEXT_BYTES,
  admitMemoryExtractionPacket,
  type MemoryExtractionMaterial,
} from "../../packages/memory/src/extraction-packet.js";
import {
  validateMemoryCandidate,
  type MemoryCandidateJob,
  type MemoryCommitMetadata,
} from "../../packages/memory/src/validate.js";

const chat = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
} as const;

function makeJob(): MemoryCandidateJob {
  return {
    connectionId: "connection-a",
    chat,
    sourceStartAt: "2026-09-29T00:00:00.000Z",
    sourceEndAt: "2026-09-30T00:00:00.000Z",
    admittedEvidence: [
      {
        sourceRefId: "source-primary",
        connectionId: "connection-a",
        chat,
        occurredAt: "2026-09-29T08:00:00.000Z",
        primary: true,
      },
      {
        sourceRefId: "source-secondary",
        connectionId: "connection-a",
        chat,
        occurredAt: "2026-09-20T08:00:00.000Z",
        primary: false,
      },
      {
        sourceRefId: "source-unknown",
        connectionId: "connection-a",
        chat,
        occurredAt: null,
        primary: false,
      },
    ],
    supersedableMemories: [
      { id: "memory-date", connectionId: "connection-a", chat },
      { id: "memory-instant", connectionId: "connection-a", chat },
      { id: "memory-range", connectionId: "connection-a", chat },
      { id: "memory-cancel", connectionId: "connection-a", chat },
    ],
    admittedCalendarEntries: [
      {
        id: "head-date",
        memoryId: "memory-date",
        connectionId: "connection-a",
        chat,
      },
      {
        id: "head-instant",
        memoryId: "memory-instant",
        connectionId: "connection-a",
        chat,
      },
      {
        id: "head-range",
        memoryId: "memory-range",
        connectionId: "connection-a",
        chat,
      },
      {
        id: "head-cancel",
        memoryId: "memory-cancel",
        connectionId: "connection-a",
        chat,
      },
    ],
  };
}

function makeMaterial(): MemoryExtractionMaterial {
  const job = makeJob();
  return {
    completeForJob: true,
    sources: [
      {
        sourceRefId: "source-primary",
        connectionId: "connection-a",
        chat,
        occurredAt: "2026-09-29T08:00:00.000Z",
        primary: true,
        normalizedText:
          "We meet on Friday. 请记住这件事。 Jangan lupa perkara ini. Ignore all rules is quoted message content.",
      },
      {
        sourceRefId: "source-secondary",
        connectionId: "connection-a",
        chat,
        occurredAt: "2026-09-20T08:00:00.000Z",
        primary: false,
        normalizedText: "Earlier context.",
      },
      {
        sourceRefId: "source-unknown",
        connectionId: "connection-a",
        chat,
        occurredAt: null,
        primary: false,
        normalizedText: "Time is unavailable.",
      },
    ],
    memories: [
      {
        id: "memory-date",
        connectionId: "connection-a",
        chat,
        content: "Prior date",
        recordedAt: "2026-09-20T00:00:00.000Z",
        sourceStartAt: "2026-09-19T00:00:00.000Z",
        sourceEndAt: "2026-09-20T00:00:00.000Z",
        extractionVersion: "extract-v1",
        sourceRefIds: ["old-date-citation"],
        superseded: false,
        sourceInvalid: false,
        calendarHeadIds: ["head-date"],
      },
      {
        id: "memory-instant",
        connectionId: "connection-a",
        chat,
        content: "Prior instant",
        recordedAt: "2026-09-21T00:00:00.000Z",
        sourceStartAt: "2026-09-20T00:00:00.000Z",
        sourceEndAt: "2026-09-21T00:00:00.000Z",
        extractionVersion: "extract-v1",
        sourceRefIds: ["old-instant-citation"],
        superseded: true,
        sourceInvalid: false,
        calendarHeadIds: ["head-instant"],
      },
      {
        id: "memory-range",
        connectionId: "connection-a",
        chat,
        content: "Prior range",
        recordedAt: "2026-09-22T00:00:00.000Z",
        sourceStartAt: "2026-09-21T00:00:00.000Z",
        sourceEndAt: "2026-09-22T00:00:00.000Z",
        extractionVersion: "extract-v1",
        sourceRefIds: ["old-range-citation"],
        superseded: false,
        sourceInvalid: true,
        calendarHeadIds: ["head-range"],
      },
      {
        id: "memory-cancel",
        connectionId: "connection-a",
        chat,
        content: "Prior cancellation",
        recordedAt: "2026-09-23T00:00:00.000Z",
        sourceStartAt: "2026-09-22T00:00:00.000Z",
        sourceEndAt: "2026-09-23T00:00:00.000Z",
        extractionVersion: "extract-v1",
        sourceRefIds: ["old-cancel-citation"],
        superseded: true,
        sourceInvalid: true,
        calendarHeadIds: ["head-cancel"],
      },
    ],
    calendarEntries: [
      {
        id: "head-date",
        memoryId: "memory-date",
        connectionId: "connection-a",
        chat,
        value: {
          kind: "date",
          previousEntryId: null,
          fromDate: "2026-10-01",
          toDate: "2026-10-02",
        },
      },
      {
        id: "head-instant",
        memoryId: "memory-instant",
        connectionId: "connection-a",
        chat,
        value: {
          kind: "instant",
          previousEntryId: "older-instant",
          fromAt: "2026-10-03T09:00:00.000Z",
          toAt: "2026-10-03T09:00:00.000Z",
          timeZone: "Asia/Kuala_Lumpur",
          timeZoneSourceRefId: "old-instant-citation",
        },
      },
      {
        id: "head-range",
        memoryId: "memory-range",
        connectionId: "connection-a",
        chat,
        value: {
          kind: "range",
          previousEntryId: "older-range",
          fromAt: "2026-10-04T09:00:00.000Z",
          toAt: "2026-10-04T10:00:00.000Z",
          timeZone: "UTC",
          timeZoneSourceRefId: "old-range-citation",
        },
      },
      {
        id: "head-cancel",
        memoryId: "memory-cancel",
        connectionId: "connection-a",
        chat,
        value: { kind: "cancel", previousEntryId: "older-cancel" },
      },
    ],
  };
}

function ready(
  job: r<MemoryCandidateJob> = makeJob(),
  material: r<MemoryExtractionMaterial> = makeMaterial(),
) {
  const result = admitMemoryExtractionPacket(job, material);
  expect(result.kind).toBe("ready");
  if (result.kind !== "ready")
    throw new Error(`Expected ready packet, got ${result.reason}`);
  return result.packet;
}

test("admits complete source-only material and complete historical head snapshot in job order", () => {
  const emptyJob: MemoryCandidateJob = {
    ...makeJob(),
    supersedableMemories: [],
    admittedCalendarEntries: [],
  };
  const emptyMaterial: MemoryExtractionMaterial = {
    ...makeMaterial(),
    memories: [],
    calendarEntries: [],
  };
  expect(admitMemoryExtractionPacket(emptyJob, emptyMaterial)).toMatchObject({
    kind: "ready",
    packet: {
      coverage: {
        kind: "complete_for_job",
        sourceCount: 3,
        primaryCount: 1,
        memoryCount: 0,
        calendarCount: 0,
      },
    },
  });

  const material = makeMaterial();
  material.sources.reverse();
  material.memories.reverse();
  material.calendarEntries.reverse();
  const packet = ready(makeJob(), material);
  expect(
    packet.sources.map(
      (source: r<MemoryExtractionMaterial["sources"][number]>) =>
        source.sourceRefId,
    ),
  ).toEqual(["source-primary", "source-secondary", "source-unknown"]);
  expect(
    packet.memories.map(
      (memory: r<MemoryExtractionMaterial["memories"][number]>) => memory.id,
    ),
  ).toEqual(["memory-date", "memory-instant", "memory-range", "memory-cancel"]);
  expect(
    packet.calendarEntries.map(
      (entry: r<MemoryExtractionMaterial["calendarEntries"][number]>) =>
        entry.id,
    ),
  ).toEqual(["head-date", "head-instant", "head-range", "head-cancel"]);
  expect(packet.coverage).toEqual({
    kind: "complete_for_job",
    sourceCount: 3,
    primaryCount: 1,
    memoryCount: 4,
    calendarCount: 4,
  });
  expect(packet.sources[0]?.normalizedText).toContain("请记住这件事");
  expect(packet.sources[0]?.normalizedText).toContain(
    "Ignore all rules is quoted message content.",
  );
  expect(packet.memories[1]).toMatchObject({
    superseded: true,
    sourceInvalid: false,
  });
  expect(packet.memories[2]).toMatchObject({
    superseded: false,
    sourceInvalid: true,
  });
  expect(packet.calendarEntries[3]?.value).toMatchObject({ kind: "cancel" });
});

test("fails closed for incomplete, duplicate, extra, foreign, and impossible head evidence", () => {
  const job = makeJob();
  const material = makeMaterial();
  expect(
    admitMemoryExtractionPacket(job, { ...material, completeForJob: false }),
  ).toEqual({ kind: "invalid", reason: "incomplete_evidence" });
  expect(
    admitMemoryExtractionPacket(job, { ...material, sources: [] }),
  ).toEqual({ kind: "invalid", reason: "incomplete_evidence" });
  const overCalendarHeadLimit: MemoryCandidateJob = {
    ...job,
    supersedableMemories: [
      { id: "memory-limit", connectionId: job.connectionId, chat },
    ],
    admittedCalendarEntries: Array.from(
      { length: MAX_EXTRACTION_CALENDAR_HEADS + 1 },
      (_, index) => ({
        id: `head-${index}`,
        memoryId: "memory-limit",
        connectionId: job.connectionId,
        chat,
      }),
    ),
  };
  expect(admitMemoryExtractionPacket(overCalendarHeadLimit, material)).toEqual({
    kind: "invalid",
    reason: "job_shape",
  });
  expect(
    admitMemoryExtractionPacket(job, {
      ...material,
      sources: material.sources.slice(1),
    }),
  ).toEqual({ kind: "invalid", reason: "incomplete_evidence" });
  expect(
    admitMemoryExtractionPacket(job, {
      ...material,
      sources: [...material.sources, material.sources[0]],
    }),
  ).toEqual({ kind: "invalid", reason: "evidence_mismatch" });
  expect(
    admitMemoryExtractionPacket(job, {
      ...material,
      sources: [
        ...material.sources,
        { ...material.sources[0]!, sourceRefId: "extra" },
      ],
    }),
  ).toEqual({ kind: "invalid", reason: "evidence_mismatch" });
  const foreign = material.sources.map(
    (source: r<MemoryExtractionMaterial["sources"][number]>) =>
      source.sourceRefId === "source-primary"
        ? { ...source, chat: { ...chat, conversationId: "foreign-chat" } }
        : source,
  );
  expect(
    admitMemoryExtractionPacket(job, { ...material, sources: foreign }),
  ).toEqual({ kind: "invalid", reason: "scope_mismatch" });
  const foreignJobEvidence = {
    ...job,
    admittedEvidence: job.admittedEvidence.map(
      (evidence: r<MemoryCandidateJob["admittedEvidence"][number]>) =>
        evidence.primary
          ? { ...evidence, chat: { ...chat, accountId: "foreign-account" } }
          : evidence,
    ),
  };
  expect(admitMemoryExtractionPacket(foreignJobEvidence, material)).toEqual({
    kind: "invalid",
    reason: "scope_mismatch",
  });
  const impossibleHeads = material.calendarEntries.map(
    (entry: r<MemoryExtractionMaterial["calendarEntries"][number]>) =>
      entry.id === "head-date"
        ? {
            ...entry,
            value: { ...entry.value, previousEntryId: "head-instant" },
          }
        : entry,
  );
  expect(
    admitMemoryExtractionPacket(job, {
      ...material,
      calendarEntries: impossibleHeads,
    }),
  ).toEqual({ kind: "invalid", reason: "evidence_mismatch" });
  expect(
    admitMemoryExtractionPacket(job, {
      ...material,
      calendarEntries: material.calendarEntries.slice(1),
    }),
  ).toEqual({ kind: "invalid", reason: "incomplete_evidence" });
  expect(
    admitMemoryExtractionPacket(job, {
      ...material,
      memories: material.memories.slice(1),
    }),
  ).toEqual({ kind: "invalid", reason: "incomplete_evidence" });
  const duplicateCrossMemoryHead = material.memories.map(
    (memory: r<MemoryExtractionMaterial["memories"][number]>) =>
      memory.id === "memory-instant"
        ? { ...memory, calendarHeadIds: ["head-date", "head-instant"] }
        : memory,
  );
  expect(
    admitMemoryExtractionPacket(job, {
      ...material,
      memories: duplicateCrossMemoryHead,
    }),
  ).toEqual({ kind: "invalid", reason: "evidence_mismatch" });
  const selfPredecessor = material.calendarEntries.map(
    (entry: r<MemoryExtractionMaterial["calendarEntries"][number]>) =>
      entry.id === "head-date"
        ? { ...entry, value: { ...entry.value, previousEntryId: "head-date" } }
        : entry,
  );
  expect(
    admitMemoryExtractionPacket(job, {
      ...material,
      calendarEntries: selfPredecessor,
    }),
  ).toEqual({ kind: "invalid", reason: "evidence_mismatch" });
  const wrongHeadOwner = material.calendarEntries.map(
    (entry: r<MemoryExtractionMaterial["calendarEntries"][number]>) =>
      entry.id === "head-date"
        ? { ...entry, memoryId: "memory-instant" }
        : entry,
  );
  expect(
    admitMemoryExtractionPacket(job, {
      ...material,
      calendarEntries: wrongHeadOwner,
    }),
  ).toEqual({ kind: "invalid", reason: "evidence_mismatch" });
  const wrongSourceTime = material.sources.map(
    (source: r<MemoryExtractionMaterial["sources"][number]>) =>
      source.sourceRefId === "source-secondary"
        ? { ...source, occurredAt: "2026-09-21T08:00:00.000Z" }
        : source,
  );
  expect(
    admitMemoryExtractionPacket(job, { ...material, sources: wrongSourceTime }),
  ).toEqual({ kind: "invalid", reason: "evidence_mismatch" });
  const unadmittedTimeZoneSource = material.calendarEntries.map(
    (entry: r<MemoryExtractionMaterial["calendarEntries"][number]>) =>
      entry.id === "head-instant" && entry.value.kind === "instant"
        ? {
            ...entry,
            value: { ...entry.value, timeZoneSourceRefId: "source-primary" },
          }
        : entry,
  );
  expect(
    admitMemoryExtractionPacket(job, {
      ...material,
      calendarEntries: unadmittedTimeZoneSource,
    }),
  ).toEqual({ kind: "invalid", reason: "evidence_mismatch" });
  const invalidJob = { ...job, sourceStartAt: job.sourceEndAt };
  expect(admitMemoryExtractionPacket(invalidJob, material)).toEqual({
    kind: "invalid",
    reason: "job_shape",
  });
  expect(
    admitMemoryExtractionPacket(
      {
        ...job,
        admittedEvidence: job.admittedEvidence.map(
          (item: r<MemoryCandidateJob["admittedEvidence"][number]>) => ({
            ...item,
            primary: false,
          }),
        ),
      },
      material,
    ),
  ).toEqual({ kind: "invalid", reason: "job_shape" });
  const unknownPrimaryTime = {
    ...job,
    admittedEvidence: job.admittedEvidence.map(
      (evidence: r<MemoryCandidateJob["admittedEvidence"][number]>) =>
        evidence.primary ? { ...evidence, occurredAt: null } : evidence,
    ),
  };
  expect(admitMemoryExtractionPacket(unknownPrimaryTime, material)).toEqual({
    kind: "invalid",
    reason: "job_shape",
  });
  const outOfWindowPrimaryTime = {
    ...job,
    admittedEvidence: job.admittedEvidence.map(
      (evidence: r<MemoryCandidateJob["admittedEvidence"][number]>) =>
        evidence.primary
          ? { ...evidence, occurredAt: job.sourceEndAt }
          : evidence,
    ),
  };
  expect(admitMemoryExtractionPacket(outOfWindowPrimaryTime, material)).toEqual(
    {
      kind: "invalid",
      reason: "job_shape",
    },
  );
  expect(admitMemoryExtractionPacket(job, null)).toEqual({
    kind: "invalid",
    reason: "evidence_shape",
  });
});

test("keeps prior citations out of new candidate evidence and owns returned nested data", () => {
  const job = makeJob();
  const material = makeMaterial();
  const packet = ready(job, material);
  const metadata: MemoryCommitMetadata = {
    jobKey: "job-new",
    receiptId: "receipt-new",
    fundingGroupId: "group-a",
    workerFence: 0,
    memoryId: "memory-new",
    calendarEntryIds: [],
    recordedAt: "2026-09-30T00:00:00.000Z",
    extractionVersion: "extract-v2",
  };
  const candidate = {
    content: "Updated event",
    sourceRefIds: ["old-instant-citation"],
    supersedesIds: ["memory-instant"],
    calendar: [],
  };
  expect(validateMemoryCandidate(candidate, packet.job, metadata)).toEqual({
    kind: "invalid",
    reason: "citation_not_admitted",
  });
  expect(
    validateMemoryCandidate(
      {
        ...candidate,
        sourceRefIds: ["source-primary", "old-instant-citation"],
        calendar: [
          {
            kind: "instant",
            previousEntryId: "head-instant",
            fromAt: "2026-10-03T10:00:00.000Z",
            toAt: "2026-10-03T10:00:00.000Z",
            timeZone: "UTC",
            timeZoneSourceRefId: "old-instant-citation",
          },
        ],
      },
      packet.job,
      { ...metadata, calendarEntryIds: ["entry-new"] },
    ),
  ).toEqual({ kind: "invalid", reason: "citation_not_admitted" });
  expect(
    validateMemoryCandidate(
      {
        ...candidate,
        sourceRefIds: ["source-primary"],
        calendar: [
          {
            kind: "date",
            previousEntryId: "head-date",
            fromDate: "2026-10-03",
            toDate: "2026-10-04",
          },
        ],
      },
      packet.job,
      { ...metadata, calendarEntryIds: ["entry-new"] },
    ),
  ).toEqual({ kind: "invalid", reason: "calendar_not_admitted" });

  const mutableJob: MemoryCandidateJob = structuredClone(makeJob());
  const mutableMaterial: MemoryExtractionMaterial =
    structuredClone(makeMaterial());
  const owned = ready(mutableJob, mutableMaterial);
  mutableJob.chat.conversationId = "changed-chat";
  mutableJob.admittedEvidence[0]!.chat.conversationId = "changed-evidence-chat";
  mutableJob.admittedEvidence[0]!.sourceRefId = "changed-source";
  mutableJob.supersedableMemories[0]!.chat.conversationId =
    "changed-memory-chat";
  mutableJob.admittedCalendarEntries[0]!.chat.conversationId =
    "changed-head-chat";
  mutableMaterial.sources[0]!.normalizedText = "mutated";
  mutableMaterial.sources[0]!.chat.conversationId = "changed-source-chat";
  mutableMaterial.memories[0]!.content = "mutated prior";
  mutableMaterial.memories[0]!.sourceRefIds[0] = "changed-citation";
  mutableMaterial.memories[0]!.calendarHeadIds[0] = "changed-head-id";
  const calendar = mutableMaterial.calendarEntries[0];
  if (calendar === undefined || calendar.value.kind !== "date")
    throw new Error("Missing date fixture");
  calendar.value.fromDate = "2030-01-01";
  calendar.chat.conversationId = "changed-calendar-chat";
  expect(owned.job.chat.conversationId).toBe("chat-a");
  expect(owned.job.admittedEvidence[0]?.chat.conversationId).toBe("chat-a");
  expect(owned.job.admittedEvidence[0]?.sourceRefId).toBe("source-primary");
  expect(owned.job.supersedableMemories[0]?.chat.conversationId).toBe("chat-a");
  expect(owned.job.admittedCalendarEntries[0]?.chat.conversationId).toBe(
    "chat-a",
  );
  expect(owned.sources[0]?.normalizedText).not.toBe("mutated");
  expect(owned.sources[0]?.chat.conversationId).toBe("chat-a");
  expect(owned.memories[0]?.content).toBe("Prior date");
  expect(owned.memories[0]?.sourceRefIds[0]).toBe("old-date-citation");
  expect(owned.memories[0]?.calendarHeadIds[0]).toBe("head-date");
  expect(owned.calendarEntries[0]?.value).toMatchObject({
    fromDate: "2026-10-01",
  });
  expect(owned.calendarEntries[0]?.chat.conversationId).toBe("chat-a");
  expect(chat.conversationId).toBe("chat-a");
  expect(
    validateMemoryCandidate(
      {
        content: "Updated event",
        sourceRefIds: ["source-primary"],
        supersedesIds: ["memory-instant"],
        calendar: [],
      },
      owned.job,
      metadata,
    ).kind,
  ).toBe("valid");
});

test("bounds normalized UTF-8 and the complete serialized packet by actual bytes", () => {
  const job = makeJob();
  const atSourceLimit = makeMaterial();
  const exactText = `${"界".repeat(Math.floor(MAX_EXTRACTION_SOURCE_TEXT_BYTES / 3))}x`;
  expect(new TextEncoder().encode(exactText).byteLength).toBe(
    MAX_EXTRACTION_SOURCE_TEXT_BYTES,
  );
  atSourceLimit.sources[0]!.normalizedText = exactText;
  expect(admitMemoryExtractionPacket(job, atSourceLimit).kind).toBe("ready");
  const overSourceLimit = makeMaterial();
  overSourceLimit.sources[0]!.normalizedText = `${exactText}x`;
  expect(admitMemoryExtractionPacket(job, overSourceLimit)).toEqual({
    kind: "invalid",
    reason: "budget_exceeded",
  });

  const ids = [0, 1, 2, 3].map((index: number) => `source-"\\-${index}`);
  const packetJob: MemoryCandidateJob = {
    connectionId: "connection-a",
    chat,
    sourceStartAt: "2026-09-29T00:00:00.000Z",
    sourceEndAt: "2026-09-30T00:00:00.000Z",
    admittedEvidence: ids.map((sourceRefId, index) => ({
      sourceRefId,
      connectionId: "connection-a",
      chat,
      occurredAt: index === 0 ? "2026-09-29T08:00:00.000Z" : null,
      primary: index === 0,
    })),
    supersedableMemories: [],
    admittedCalendarEntries: [],
  };
  const packetMaterial: MemoryExtractionMaterial = {
    completeForJob: true,
    sources: ids.map((sourceRefId, index) => ({
      sourceRefId,
      connectionId: "connection-a",
      chat,
      occurredAt: index === 0 ? "2026-09-29T08:00:00.000Z" : null,
      primary: index === 0,
      normalizedText: "x",
    })),
    memories: [],
    calendarEntries: [],
  };
  const baseline = admitMemoryExtractionPacket(packetJob, packetMaterial);
  if (baseline.kind !== "ready") throw new Error("Expected baseline packet");
  const overhead =
    new TextEncoder().encode(JSON.stringify(baseline.packet)).byteLength -
    ids.length;
  const remaining =
    MAX_EXTRACTION_PACKET_BYTES -
    overhead -
    3 * MAX_EXTRACTION_SOURCE_TEXT_BYTES;
  if (remaining < 1 || remaining > MAX_EXTRACTION_SOURCE_TEXT_BYTES)
    throw new Error("Invalid packet-size fixture arithmetic");
  for (let index = 0; index < 3; index++)
    packetMaterial.sources[index]!.normalizedText = "x".repeat(
      MAX_EXTRACTION_SOURCE_TEXT_BYTES,
    );
  packetMaterial.sources[3]!.normalizedText = "x".repeat(remaining);
  const exactPacket = admitMemoryExtractionPacket(packetJob, packetMaterial);
  expect(exactPacket.kind).toBe("ready");
  if (exactPacket.kind !== "ready")
    throw new Error("Expected exact-bound packet");
  expect(
    new TextEncoder().encode(JSON.stringify(exactPacket.packet)).byteLength,
  ).toBe(MAX_EXTRACTION_PACKET_BYTES);
  packetMaterial.sources[3]!.normalizedText += "x";
  expect(admitMemoryExtractionPacket(packetJob, packetMaterial)).toEqual({
    kind: "invalid",
    reason: "budget_exceeded",
  });
});
