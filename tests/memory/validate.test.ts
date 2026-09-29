import { expect, test } from "bun:test";

import {
  validateMemoryCandidate,
  type MemoryCandidateJob,
} from "../../packages/memory/src/validate.js";
import type { CommitMemoryInput } from "../../packages/storage/src/tenant.js";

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
};

const candidate: CommitMemoryInput = {
  jobKey: "job-a",
  receiptId: "receipt-a",
  fundingGroupId: "group-a",
  workerFence: 0,
  memory: {
    id: "memory-a",
    connectionId: "connection-a",
    network: "whatsapp",
    accountId: "account-a",
    realmId: null,
    conversationId: "chat-a",
    content: "The appointment is next Monday",
    recordedAt: "2026-09-30T00:00:00.000Z",
    effectiveAt: "2026-10-05T00:00:00.000Z",
    extractionVersion: "synthetic-v1",
  },
  sourceRefIds: ["primary-a", "context-a"],
  supersedesIds: ["old-a"],
};

test("candidate validation admits exact primary evidence and earlier same-chat context", () => {
  const result = validateMemoryCandidate(candidate, job);
  expect(result.kind).toBe("valid");
  if (result.kind !== "valid") return;
  expect(result.input.sourceRefIds).toEqual(["primary-a", "context-a"]);
  expect(result.input.supersedesIds).toEqual(["old-a"]);
  expect(result.input.memory.effectiveAt).toBe("2026-10-05T00:00:00.000Z");
  expect(result.input).not.toBe(candidate);
  expect(result.input.memory).not.toBe(candidate.memory);
  expect(result.input.sourceRefIds).not.toBe(candidate.sourceRefIds);
});

test("candidate validation rejects invented, duplicate and foreign-chat citations", () => {
  expect(
    validateMemoryCandidate(
      { ...candidate, sourceRefIds: ["primary-a", "invented"] },
      job,
    ),
  ).toEqual({ kind: "invalid", reason: "citation_not_admitted" });
  expect(
    validateMemoryCandidate(
      { ...candidate, sourceRefIds: ["primary-a", "primary-a"] },
      job,
    ),
  ).toEqual({ kind: "invalid", reason: "citation_not_admitted" });
  expect(
    validateMemoryCandidate(
      { ...candidate, sourceRefIds: ["primary-a", "foreign-a"] },
      job,
    ),
  ).toEqual({ kind: "invalid", reason: "citation_not_admitted" });
});

test("candidate validation requires a primary citation inside the half-open source interval", () => {
  expect(
    validateMemoryCandidate({ ...candidate, sourceRefIds: ["context-a"] }, job),
  ).toEqual({ kind: "invalid", reason: "no_primary_citation" });
  expect(
    validateMemoryCandidate(candidate, {
      ...job,
      admittedEvidence: [
        { ...job.admittedEvidence[0]!, occurredAt: job.sourceEndAt },
        ...job.admittedEvidence.slice(1),
      ],
    }),
  ).toEqual({ kind: "invalid", reason: "citation_not_admitted" });
  expect(
    validateMemoryCandidate(candidate, {
      ...job,
      admittedEvidence: [
        { ...job.admittedEvidence[0]!, occurredAt: null },
        ...job.admittedEvidence.slice(1),
      ],
    }),
  ).toEqual({ kind: "invalid", reason: "citation_not_admitted" });
});

test("candidate validation rejects foreign supersession and candidate chat", () => {
  expect(
    validateMemoryCandidate(
      { ...candidate, supersedesIds: ["old-foreign"] },
      job,
    ),
  ).toEqual({ kind: "invalid", reason: "invalid_supersession" });
  expect(
    validateMemoryCandidate(
      {
        ...candidate,
        memory: { ...candidate.memory, conversationId: "chat-b" },
      },
      job,
    ),
  ).toEqual({ kind: "invalid", reason: "candidate_scope" });
});

test("candidate validation rejects malformed dates and empty facts", () => {
  expect(
    validateMemoryCandidate(
      {
        ...candidate,
        memory: { ...candidate.memory, effectiveAt: "tomorrow" },
      },
      job,
    ),
  ).toEqual({ kind: "invalid", reason: "candidate_shape" });
  expect(
    validateMemoryCandidate(
      { ...candidate, memory: { ...candidate.memory, content: "  " } },
      job,
    ),
  ).toEqual({ kind: "invalid", reason: "candidate_shape" });
});
