import { expect, test } from "bun:test";

import type { MemoryCandidateJob } from "../../packages/memory/src/validate.js";
import { MAX_NO_MEMORY_COMMIT_BYTES } from "../../packages/storage/src/tenant.js";
import {
  admitMemoryExtractionPacket,
  type MemoryExtractionMaterial,
  type MemoryExtractionPacket,
} from "../../packages/memory/src/extraction-packet.js";
import {
  OPENAI_EXTRACTION_MODEL,
  OPENAI_EXTRACTION_PROMPT,
  type OpenAIMemoryExtractionResult,
} from "../../packages/memory/src/openai-extraction.js";
import {
  prepareNoMemoryCommit,
  type NoMemoryCommitMetadata,
} from "../../packages/memory/src/no-candidate.js";
import type { CanonicalChatRef } from "@telephone/contracts/source";

const CHAT: CanonicalChatRef = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
};

function extractionInputs(sourceCount = 2): {
  job: MemoryCandidateJob;
  material: MemoryExtractionMaterial;
} {
  const evidence: MemoryCandidateJob["admittedEvidence"] = [
    {
      sourceRefId: "source-primary",
      connectionId: "connection-a",
      chat: CHAT,
      occurredAt: "2026-09-30T01:00:00.000Z",
      primary: true,
    },
    ...Array.from({ length: sourceCount - 1 }, (_, index) => ({
      sourceRefId: `source-context-${index}`,
      connectionId: "connection-a",
      chat: CHAT,
      occurredAt: "2026-09-30T02:00:00.000Z",
      primary: false,
    })),
  ];
  const job: MemoryCandidateJob = {
    connectionId: "connection-a",
    chat: CHAT,
    sourceStartAt: "2026-09-30T00:00:00.000Z",
    sourceEndAt: "2026-10-01T00:00:00.000Z",
    admittedEvidence: evidence,
    supersedableMemories: [
      { id: "memory-old", connectionId: "connection-a", chat: CHAT },
      { id: "memory-older", connectionId: "connection-a", chat: CHAT },
    ],
    admittedCalendarEntries: [
      {
        id: "calendar-old",
        memoryId: "memory-old",
        connectionId: "connection-a",
        chat: CHAT,
      },
      {
        id: "calendar-older",
        memoryId: "memory-older",
        connectionId: "connection-a",
        chat: CHAT,
      },
    ],
  };
  return {
    job,
    material: {
      completeForJob: true,
      sources: evidence.map((source: r<(typeof evidence)[number]>) => ({
        ...source,
        normalizedText: `Admitted text for ${source.sourceRefId}.`,
      })),
      memories: [
        {
          id: "memory-old",
          connectionId: "connection-a",
          chat: CHAT,
          content: "Prior normalized fact.",
          recordedAt: "2026-09-29T00:00:00.000Z",
          sourceStartAt: "2026-09-28T00:00:00.000Z",
          sourceEndAt: "2026-09-29T00:00:00.000Z",
          extractionVersion: "memory-extraction-v1",
          sourceRefIds: ["source-older"],
          superseded: false,
          sourceInvalid: false,
          calendarHeadIds: ["calendar-old"],
        },
        {
          id: "memory-older",
          connectionId: "connection-a",
          chat: CHAT,
          content: "Earlier prior normalized fact.",
          recordedAt: "2026-09-28T00:00:00.000Z",
          sourceStartAt: "2026-09-27T00:00:00.000Z",
          sourceEndAt: "2026-09-28T00:00:00.000Z",
          extractionVersion: "memory-extraction-v1",
          sourceRefIds: ["source-earlier"],
          superseded: false,
          sourceInvalid: false,
          calendarHeadIds: ["calendar-older"],
        },
      ],
      calendarEntries: [
        {
          id: "calendar-old",
          memoryId: "memory-old",
          connectionId: "connection-a",
          chat: CHAT,
          value: {
            kind: "date",
            previousEntryId: null,
            fromDate: "2026-12-01",
            toDate: "2026-12-02",
          },
        },
        {
          id: "calendar-older",
          memoryId: "memory-older",
          connectionId: "connection-a",
          chat: CHAT,
          value: {
            kind: "date",
            previousEntryId: null,
            fromDate: "2027-01-01",
            toDate: "2027-01-02",
          },
        },
      ],
    },
  };
}

function packetOrThrow(
  job: r<MemoryCandidateJob>,
  material: r<MemoryExtractionMaterial>,
): MemoryExtractionPacket {
  const admission = admitMemoryExtractionPacket(job, material);
  if (admission.kind !== "ready")
    throw new Error(`Fixture packet rejected: ${admission.reason}`);
  return admission.packet;
}

function metadata(): NoMemoryCommitMetadata {
  return {
    jobKey: "job-no-memory",
    receiptId: "receipt-no-memory",
    fundingGroupId: "group-a",
    workerFence: 0,
    extractionVersion: "memory-extraction-v1",
    completedAt: "2026-09-30T01:05:00.000Z",
  };
}

function noCandidateResult(
  job: r<MemoryCandidateJob>,
): Extract<OpenAIMemoryExtractionResult, { kind: "no_candidate" }> {
  return {
    kind: "no_candidate",
    job,
    model: OPENAI_EXTRACTION_MODEL,
    promptVersion: OPENAI_EXTRACTION_PROMPT,
    usage: {
      kind: "known",
      inputTokens: 100,
      outputTokens: 20,
      totalTokens: 120,
    },
  };
}

function fixture() {
  const { job, material } = extractionInputs();
  return { packet: packetOrThrow(job, material), material };
}

test("prepares a bounded no-candidate receipt from exact admitted source descriptors", () => {
  const { packet } = fixture();
  const prepared = prepareNoMemoryCommit(
    packet,
    noCandidateResult(packet.job),
    metadata(),
  );
  expect(prepared.kind).toBe("ready");
  if (prepared.kind !== "ready") return;
  expect(prepared.input).toEqual({
    ...metadata(),
    connectionId: "connection-a",
    chat: CHAT,
    sourceStartAt: "2026-09-30T00:00:00.000Z",
    sourceEndAt: "2026-10-01T00:00:00.000Z",
    sources: [
      {
        sourceRefId: "source-primary",
        occurredAt: "2026-09-30T01:00:00.000Z",
        primary: true,
      },
      {
        sourceRefId: "source-context-0",
        occurredAt: "2026-09-30T02:00:00.000Z",
        primary: false,
      },
    ],
    model: OPENAI_EXTRACTION_MODEL,
    promptVersion: OPENAI_EXTRACTION_PROMPT,
  });
});

test("rejects packet coverage corruption and nonterminal or unsafe extraction results", () => {
  const { packet } = fixture();
  expect(
    prepareNoMemoryCommit(
      { ...packet, coverage: { ...packet.coverage, sourceCount: 99 } },
      noCandidateResult(packet.job),
      metadata(),
    ),
  ).toEqual({ kind: "invalid", reason: "packet" });
  const invalidPackets: MemoryExtractionPacket[] = [
    {
      ...packet,
      job: {
        ...packet.job,
        chat: { ...packet.job.chat, conversationId: "foreign-chat" },
      },
    },
    {
      ...packet,
      job: { ...packet.job, sourceStartAt: "2026-09-30T01:30:00.000Z" },
    },
    {
      ...packet,
      sources: packet.sources.map(
        (source: r<(typeof packet.sources)[number]>, index: r<number>) =>
          index === 0
            ? { ...source, occurredAt: "2026-09-30T03:00:00.000Z" }
            : source,
      ),
    },
    {
      ...packet,
      job: {
        ...packet.job,
        supersedableMemories: packet.job.supersedableMemories.slice(1),
      },
    },
  ];
  for (const invalidPacket of invalidPackets) {
    expect(
      prepareNoMemoryCommit(
        invalidPacket,
        noCandidateResult(packet.job),
        metadata(),
      ),
    ).toEqual({ kind: "invalid", reason: "packet" });
  }

  const invalidResults: OpenAIMemoryExtractionResult[] = [
    {
      kind: "candidate",
      candidate: {
        content: "A supported fact.",
        sourceRefIds: ["source-primary"],
        supersedesIds: [],
        calendar: [],
      },
      job: packet.job,
      model: OPENAI_EXTRACTION_MODEL,
      promptVersion: OPENAI_EXTRACTION_PROMPT,
      usage: {
        kind: "known",
        inputTokens: 100,
        outputTokens: 20,
        totalTokens: 120,
      },
    },
    {
      kind: "refused",
      usage: {
        kind: "known",
        inputTokens: 100,
        outputTokens: 0,
        totalTokens: 100,
      },
    },
    { kind: "transport_error", usage: { kind: "unknown" } },
    { kind: "usage_unknown", usage: { kind: "unknown" } },
    {
      ...noCandidateResult(packet.job),
      usage: {
        kind: "known",
        inputTokens: 100,
        outputTokens: 20,
        totalTokens: 121,
      },
    },
    {
      ...noCandidateResult(packet.job),
      usage: {
        kind: "known",
        inputTokens: Number.MAX_SAFE_INTEGER,
        outputTokens: 1,
        totalTokens: Number.MAX_SAFE_INTEGER,
      },
    },
  ];
  for (const result of invalidResults) {
    expect(prepareNoMemoryCommit(packet, result, metadata())).toEqual({
      kind: "invalid",
      reason: "result",
    });
  }
});

test("rejects a re-admitted result job with changed scope, bounds, descriptor or order", () => {
  const { packet, material } = fixture();
  const jobs: MemoryCandidateJob[] = [
    { ...packet.job, connectionId: "connection-other" },
    { ...packet.job, sourceEndAt: "2026-10-02T00:00:00.000Z" },
    {
      ...packet.job,
      admittedEvidence: [...packet.job.admittedEvidence].reverse(),
    },
    {
      ...packet.job,
      admittedEvidence: packet.job.admittedEvidence.map(
        (
          source: r<(typeof packet.job.admittedEvidence)[number]>,
          index: r<number>,
        ) =>
          index === 0
            ? { ...source, occurredAt: "2026-09-30T03:00:00.000Z" }
            : source,
      ),
    },
    {
      ...packet.job,
      supersedableMemories: [
        { id: "memory-other", connectionId: "connection-a", chat: CHAT },
      ],
    },
    {
      ...packet.job,
      supersedableMemories: [...packet.job.supersedableMemories].reverse(),
    },
    {
      ...packet.job,
      admittedCalendarEntries: [
        {
          id: "calendar-other",
          memoryId: "memory-old",
          connectionId: "connection-a",
          chat: CHAT,
        },
      ],
    },
    {
      ...packet.job,
      admittedCalendarEntries: [
        ...packet.job.admittedCalendarEntries,
      ].reverse(),
    },
  ];
  for (const job of jobs) {
    expect(
      prepareNoMemoryCommit(packet, noCandidateResult(job), metadata()),
    ).toEqual({ kind: "invalid", reason: "result" });
  }
  expect(
    prepareNoMemoryCommit(
      packetOrThrow(packet.job, material),
      noCandidateResult(packet.job),
      { ...metadata(), completedAt: "2026-09-30T01:06:00.000Z" },
    ).kind,
  ).toBe("ready");
});

test("validates trusted metadata and the actual UTF-8 commit descriptor size", () => {
  const { packet } = fixture();
  const invalidMetadata: NoMemoryCommitMetadata[] = [
    { ...metadata(), receiptId: "" },
    { ...metadata(), workerFence: -1 },
    { ...metadata(), completedAt: "2026-09-30T01:05:00Z" },
    { ...metadata(), extractionVersion: "" },
  ];
  for (const item of invalidMetadata) {
    expect(
      prepareNoMemoryCommit(packet, noCandidateResult(packet.job), item),
    ).toEqual({ kind: "invalid", reason: "metadata" });
  }

  const evidence = Array.from({ length: 100 }, (_, index) => ({
    sourceRefId: `${index.toString().padStart(3, "0")}${"界".repeat(250)}`,
    connectionId: "connection-a",
    chat: CHAT,
    occurredAt: index === 0 ? "2026-09-30T01:00:00.000Z" : null,
    primary: index === 0,
  }));
  const wideJob: MemoryCandidateJob = {
    ...packet.job,
    admittedEvidence: evidence,
  };
  const wideMaterial: MemoryExtractionMaterial = {
    completeForJob: true,
    sources: evidence.map((source: r<(typeof evidence)[number]>) => ({
      ...source,
      normalizedText: "x",
    })),
    memories: packet.memories,
    calendarEntries: packet.calendarEntries,
  };
  const widePacket = packetOrThrow(wideJob, wideMaterial);
  const serializedInput = {
    ...metadata(),
    connectionId: "connection-a",
    chat: CHAT,
    sourceStartAt: "2026-09-30T00:00:00.000Z",
    sourceEndAt: "2026-10-01T00:00:00.000Z",
    sources: evidence.map((source: r<(typeof evidence)[number]>) => ({
      sourceRefId: source.sourceRefId,
      occurredAt: source.occurredAt,
      primary: source.primary,
    })),
    model: OPENAI_EXTRACTION_MODEL,
    promptVersion: OPENAI_EXTRACTION_PROMPT,
  };
  expect(
    Buffer.byteLength(JSON.stringify(serializedInput), "utf8"),
  ).toBeGreaterThan(MAX_NO_MEMORY_COMMIT_BYTES);
  expect(
    prepareNoMemoryCommit(
      widePacket,
      noCandidateResult(widePacket.job),
      metadata(),
    ),
  ).toEqual({ kind: "invalid", reason: "metadata" });
});

test("owns prepared descriptors and documents the unbound packet-text identity", () => {
  const { packet } = fixture();
  const trusted = metadata();
  const prepared = prepareNoMemoryCommit(
    packet,
    noCandidateResult(packet.job),
    trusted,
  );
  expect(prepared.kind).toBe("ready");
  if (prepared.kind !== "ready") return;
  trusted.jobKey = "mutated-job";
  packet.job.chat.conversationId = "mutated-chat";
  packet.job.admittedEvidence[0]!.occurredAt = null;
  expect(prepared.input.jobKey).toBe("job-no-memory");
  expect(prepared.input.chat.conversationId).toBe("chat-a");
  expect(prepared.input.sources[0]?.occurredAt).toBe(
    "2026-09-30T01:00:00.000Z",
  );

  const fresh = fixture().packet;
  const modifiedTextPacket: MemoryExtractionPacket = {
    ...fresh,
    sources: fresh.sources.map(
      (source: r<(typeof fresh.sources)[number]>, index: r<number>) =>
        index === 0
          ? { ...source, normalizedText: "Different but admitted text." }
          : source,
    ),
    memories: fresh.memories.map(
      (memory: r<(typeof fresh.memories)[number]>) => ({
        ...memory,
        content: "Different but structurally valid prior memory text.",
        chat: { ...memory.chat },
        sourceRefIds: [...memory.sourceRefIds],
        calendarHeadIds: [...memory.calendarHeadIds],
      }),
    ),
  };
  const accepted = prepareNoMemoryCommit(
    modifiedTextPacket,
    noCandidateResult(modifiedTextPacket.job),
    metadata(),
  );
  expect(accepted.kind).toBe("ready");
});
