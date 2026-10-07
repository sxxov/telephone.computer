import { expect, test } from "bun:test";

import {
  AcceptedPaidChatTerminal,
  LookupIngestTerminal,
  LookupIngestTerminalResult,
  MAX_OBSERVED_GROUP_MATERIAL_BYTES,
  MAX_OBSERVED_READ_BYTES,
  MAX_OBSERVED_STEP_BYTES,
  ContinuedContextVerified,
  ContinuedKnownWork,
  ContinuedSuggestionReceipt,
  ObservedAttemptResult,
  ObservedClassificationResult,
  ObservedEffectResult,
  ObservedGroupMaterial,
  ObservedMemberCommitted,
  ObservedPriorHeads,
  ObservedSuggestionAttempt,
  ObservedWorkStep,
  ObservedContinuationStep,
  ReadCommonSuggestion,
  ReadCommonSuggestionResult,
  SealedObservedWork,
  type LookupIngestTerminal as Lookup,
} from "../../packages/contracts/src/observed-work.js";
import { MemoryExtractionCandidate } from "../../packages/contracts/src/memory.js";
import type { SourceMessageRef } from "../../packages/contracts/src/source.js";

const localId = "0123456789abcdef0123456789abcdef0123456789abcdef";
const digest = "a".repeat(64);
const chat = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
} as const;
const source: SourceMessageRef = {
  chat,
  messageId: "message-a",
  partId: "part-a",
};
const readRequest = {
  groupId: "group-a",
  ownerConnectionId: "owner-a",
  source,
};
const lookup: Lookup = {
  registrationId: "registration-a",
  sourceLinkId: "source-link-a",
  ownerConnectionId: "owner-a",
  localConnectionId: localId,
  connectionGeneration: "fedcba9876543210fedcba9876543210fedcba9876543210",
  linkEpoch: "abcdef0123456789abcdef0123456789abcdef0123456789",
  batchId: "batch-a",
  windowId: "7",
  windowIdentityDigest: digest,
  bodySha256: "b".repeat(64),
};
const terminal = {
  version: 1,
  kind: "committed",
  disposition: "complete_for_job",
  historyCoverage: "local_partial",
  lookupDigest: "c".repeat(64),
  bindingDigest: "d".repeat(64),
  observationCount: 1,
  memberDigest: "e".repeat(64),
  candidateId: "f".repeat(64),
  candidateDigest: "0".repeat(64),
  acceptanceId: "1".repeat(64),
  acceptanceDigest: "2".repeat(64),
  acceptedAt: "2026-10-03T01:02:03.123Z",
} as const;

test("common suggestion request preserves tagged part and revision identity", () => {
  const absentPart = { chat, messageId: "message-a" };
  const emptyPart = { ...absentPart, partId: "" };
  expect(
    ReadCommonSuggestion.allows({ ...readRequest, source: absentPart }),
  ).toBe(true);
  expect(
    ReadCommonSuggestion.allows({ ...readRequest, source: emptyPart }),
  ).toBe(true);
  const parsedAbsent = ReadCommonSuggestion.assert({
    ...readRequest,
    source: absentPart,
  });
  const parsedEmpty = ReadCommonSuggestion.assert({
    ...readRequest,
    source: emptyPart,
  });
  expect("partId" in parsedAbsent.source).toBe(false);
  expect(parsedEmpty.source.partId).toBe("");
  expect(
    ReadCommonSuggestion.allows({
      ...readRequest,
      source: { ...absentPart, revisionId: "revision-a" },
    }),
  ).toBe(true);
  expect(
    ReadCommonSuggestion.allows({
      ...readRequest,
      source: { ...absentPart, revisionId: "" },
    }),
  ).toBe(false);
  expect(
    ReadCommonSuggestion.allows({ ...readRequest, targetKey: "client-key" }),
  ).toBe(false);
  expect(ReadCommonSuggestion.allows({ ...readRequest, groupId: "" })).toBe(
    false,
  );
});

test("common suggestion result echoes a bounded request with strict outcomes", () => {
  const ready = {
    request: readRequest,
    kind: "ready",
    suggestionId: "suggestion-a",
    text: "A concise reply suggestion.",
  };
  expect(ReadCommonSuggestionResult.allows(ready)).toBe(true);
  expect(ReadCommonSuggestionResult.allows({ ...ready, extra: true })).toBe(
    false,
  );
  expect(
    ReadCommonSuggestionResult.allows({
      request: readRequest,
      kind: "missing",
    }),
  ).toBe(true);
  expect(
    ReadCommonSuggestionResult.allows({
      request: readRequest,
      kind: "unavailable",
    }),
  ).toBe(true);
  expect(
    ReadCommonSuggestionResult.allows({
      request: readRequest,
      kind: "not_authorized",
    }),
  ).toBe(true);
  expect(
    ReadCommonSuggestionResult.allows({
      request: readRequest,
      kind: "pending",
    }),
  ).toBe(false);
  expect(
    ReadCommonSuggestionResult.allows({
      request: readRequest,
      kind: "ready",
      suggestionId: "suggestion-a",
      text: "x".repeat(MAX_OBSERVED_READ_BYTES),
    }),
  ).toBe(false);
});

test("terminal lookup validates exact identities and signed-64-bit window IDs", () => {
  expect(LookupIngestTerminal.allows(lookup)).toBe(true);
  expect(
    LookupIngestTerminal.allows({
      ...lookup,
      localConnectionId: "a".repeat(48),
    }),
  ).toBe(true);
  expect(
    LookupIngestTerminal.allows({
      ...lookup,
      connectionGeneration: "A".repeat(48),
    }),
  ).toBe(false);
  expect(
    LookupIngestTerminal.allows({
      ...lookup,
      linkEpoch: `${lookup.linkEpoch.slice(0, 47)}g`,
    }),
  ).toBe(false);
  expect(
    LookupIngestTerminal.allows({
      ...lookup,
      windowId: "9223372036854775807",
    }),
  ).toBe(true);
  expect(
    LookupIngestTerminal.allows({
      ...lookup,
      windowId: "9223372036854775808",
    }),
  ).toBe(false);
  expect(LookupIngestTerminal.allows({ ...lookup, windowId: "07" })).toBe(
    false,
  );
  expect(
    LookupIngestTerminal.allows({ ...lookup, bodySha256: "A".repeat(64) }),
  ).toBe(false);
  expect(LookupIngestTerminal.allows({ ...lookup, extra: true })).toBe(false);
});

test("compact committed terminal has exact disposition and separate coverage", () => {
  expect(AcceptedPaidChatTerminal.allows(terminal)).toBe(true);
  expect(LookupIngestTerminalResult.allows(terminal)).toBe(true);
  expect(
    AcceptedPaidChatTerminal.allows({
      ...terminal,
      historyCoverage: "complete",
    }),
  ).toBe(false);
  expect(
    AcceptedPaidChatTerminal.allows({
      ...terminal,
      disposition: "unsupported",
    }),
  ).toBe(false);
  expect(
    AcceptedPaidChatTerminal.allows({ ...terminal, observationCount: 0 }),
  ).toBe(false);
  expect(
    AcceptedPaidChatTerminal.allows({ ...terminal, observationCount: 101 }),
  ).toBe(false);
  expect(
    AcceptedPaidChatTerminal.allows({
      ...terminal,
      acceptedAt: "2026-10-03T01:02:03.000000001Z",
    }),
  ).toBe(false);
  expect(
    AcceptedPaidChatTerminal.allows({
      ...terminal,
      acceptedAt: "2026-10-03T01:02:03+00:00",
    }),
  ).toBe(false);
  expect(
    AcceptedPaidChatTerminal.allows({
      ...terminal,
      acceptedAt: "2026-02-30T01:02:03.123Z",
    }),
  ).toBe(false);
  expect(AcceptedPaidChatTerminal.allows({ ...terminal, surprise: true })).toBe(
    false,
  );

  for (const kind of ["pending", "conflict", "not_authorized", "unavailable"])
    expect(
      LookupIngestTerminalResult.allows({
        kind,
        batchId: lookup.batchId,
        bodySha256: lookup.bodySha256,
      }),
    ).toBe(true);
  expect(
    LookupIngestTerminalResult.allows({
      kind: "pending",
      batchId: lookup.batchId,
    }),
  ).toBe(false);
});

test("internal member completion is bounded and cannot be a public terminal", () => {
  const member = {
    kind: "member_committed",
    batchId: "batch-a",
    memberIndex: 0,
    workKey: "a".repeat(64),
    snapshotId: "b".repeat(64),
    terminalId: "c".repeat(64),
  };

  expect(ObservedMemberCommitted.allows(member)).toBe(true);
  expect(ObservedMemberCommitted.allows({ ...member, memberIndex: 99 })).toBe(
    true,
  );
  for (const memberIndex of [-1, 100, 1.5, Number.NaN])
    expect(ObservedMemberCommitted.allows({ ...member, memberIndex })).toBe(
      false,
    );
  expect(ObservedMemberCommitted.allows({ ...member, batchId: "" })).toBe(
    false,
  );
  for (const field of ["workKey", "snapshotId", "terminalId"] as const)
    expect(
      ObservedMemberCommitted.allows({ ...member, [field]: "g".repeat(64) }),
    ).toBe(false);
  expect(ObservedMemberCommitted.allows({ ...member, unexpected: true })).toBe(
    false,
  );

  expect(AcceptedPaidChatTerminal.allows(terminal)).toBe(true);
  expect(terminal.version).toBe(1);
  expect(AcceptedPaidChatTerminal.allows({ ...member, version: 1 })).toBe(
    false,
  );
  expect(
    LookupIngestTerminalResult.allows({
      ...member,
      bodySha256: digest,
    }),
  ).toBe(false);
});

test("maximum valid request IDs fit a compact terminal and UTF-8 bounds stay enforced", () => {
  const unicode = "界".repeat(256);
  const oversizedRead = {
    groupId: unicode,
    ownerConnectionId: unicode,
    source: {
      chat: {
        network: "whatsapp",
        accountId: unicode,
        realmId: unicode,
        conversationId: unicode,
      },
      messageId: unicode,
      partId: unicode,
      revisionId: unicode,
    },
  };
  expect(ReadCommonSuggestion.allows(oversizedRead)).toBe(false);
  expect(
    ReadCommonSuggestion.allows({
      groupId: "团队",
      ownerConnectionId: "所有者",
      source: {
        chat: { ...chat, accountId: "帐户" },
        messageId: "消息🪁",
        partId: "媒体📷",
        revisionId: "版本一",
      },
    }),
  ).toBe(true);

  const maximumLookup: Lookup = {
    ...lookup,
    registrationId: unicode,
    sourceLinkId: unicode,
    ownerConnectionId: unicode,
    batchId: unicode,
    windowId: "9223372036854775807",
  };
  expect(LookupIngestTerminal.allows(maximumLookup)).toBe(true);
  expect(AcceptedPaidChatTerminal.allows(terminal)).toBe(true);
  expect(
    new TextEncoder().encode(JSON.stringify(terminal)).byteLength,
  ).toBeLessThan(MAX_OBSERVED_READ_BYTES);

  const maxText = {
    request: readRequest,
    kind: "ready",
    suggestionId: "suggestion-a",
    text: "界".repeat(256),
  };
  expect(ReadCommonSuggestionResult.allows(maxText)).toBe(true);
});

const workIdentity = {
  reservationId: "reservation-a",
  grantId: "grant-a",
  socketId: "socket-a",
  claimId: "claim-a",
  batchId: "batch-a",
  memberIndex: 0,
  digestVersion: 1,
  semanticDigest: "a".repeat(64),
  workKey: "b".repeat(64),
};
const extractionCandidate = {
  content: "A short, synthetic memory.",
  sourceRefIds: ["source-a"],
  supersedesIds: [],
  calendar: [],
};
const sealStep = {
  reservationId: workIdentity.reservationId,
  grantId: workIdentity.grantId,
  socketId: workIdentity.socketId,
  claimId: workIdentity.claimId,
  batchId: workIdentity.batchId,
  memberIndex: workIdentity.memberIndex,
  digestVersion: workIdentity.digestVersion,
  semanticDigest: workIdentity.semanticDigest,
  kind: "seal",
  eligibleMemberIndices: [0, 2],
  context: {
    grantId: workIdentity.grantId,
    socketId: workIdentity.socketId,
    callId: "call-a",
    ordinal: 1,
    requestDigest: "c".repeat(64),
    resultDigest: "d".repeat(64),
  },
};
const continuationMember = {
  reservationId: "reservation-current",
  grantId: "grant-current",
  socketId: "socket-current",
  continuationId: "a".repeat(64),
  batchId: "batch-original",
  memberIndex: 0,
  semanticDigest: "b".repeat(64),
};
const continuationWork = {
  ...continuationMember,
  workKey: "c".repeat(64),
  leaseId: "lease-current",
  leaseGeneration: 9,
  groupId: "group-a",
  targetChatId: "target-chat-a",
  classificationReceiptId: "d".repeat(64),
};

test("continuation work steps use strict saved-work discriminants and required evidence", () => {
  const contextProof = {
    grantId: continuationMember.grantId,
    socketId: continuationMember.socketId,
    callId: "context-call-a",
    ordinal: 1,
    requestDigest: "e".repeat(64),
    resultDigest: "f".repeat(64),
  };
  const validSteps = [
    {
      ...continuationMember,
      kind: "continue_context_proof",
      context: contextProof,
      foundRowDigest: "0".repeat(64),
    },
    { ...continuationMember, kind: "continue_known_work" },
    { ...continuationWork, kind: "continue_group_material" },
    {
      ...continuationWork,
      kind: "continue_reserve_suggestion",
      materialDigest: "1".repeat(64),
      inputDigest: "2".repeat(64),
      deadlineAt: "2026-10-07T12:00:00.000Z",
    },
    {
      ...continuationWork,
      kind: "continue_settle_suggestion",
      materialDigest: "1".repeat(64),
      inputDigest: "2".repeat(64),
      attemptId: "3".repeat(64),
      resultKind: "ready",
      usage: {
        kind: "known",
        inputTokens: 4,
        outputTokens: 6,
        totalTokens: 10,
      },
      text: "Synthetic group suggestion.",
    },
    {
      ...continuationWork,
      kind: "continue_finalize",
      materialDigest: "1".repeat(64),
      inputDigest: "2".repeat(64),
      attemptId: "3".repeat(64),
    },
  ];
  for (const step of validSteps) {
    expect(ObservedContinuationStep.allows(step)).toBe(true);
    expect(ObservedWorkStep.allows(step)).toBe(false);
  }

  expect(
    ObservedContinuationStep.allows({
      ...continuationMember,
      kind: "continue_context_proof",
      context: contextProof,
    }),
  ).toBe(false);
  expect(
    ObservedContinuationStep.allows({
      ...continuationMember,
      kind: "continue_context_proof",
      foundRowDigest: "0".repeat(64),
    }),
  ).toBe(false);
  expect(
    ObservedContinuationStep.allows({
      ...continuationWork,
      kind: "continue_reserve_suggestion",
      inputDigest: "2".repeat(64),
      deadlineAt: "2026-10-07T12:00:00Z",
    }),
  ).toBe(false);
  expect(
    ObservedContinuationStep.allows({
      ...continuationWork,
      kind: "continue_settle_suggestion",
      materialDigest: "1".repeat(64),
      inputDigest: "2".repeat(64),
      attemptId: "3".repeat(64),
      resultKind: "ready",
      usage: { kind: "not_requested" },
    }),
  ).toBe(false);
  expect(
    ObservedContinuationStep.allows({
      ...continuationWork,
      kind: "continue_finalize",
      materialDigest: "1".repeat(64),
      inputDigest: "2".repeat(64),
      attemptId: "3".repeat(64),
      snapshotId: "must-not-be-client-supplied",
    }),
  ).toBe(false);

  for (const ordinaryKind of [
    "seal",
    "reserve_extraction",
    "settle_extraction",
    "reserve_classification",
    "settle_classification",
    "finalize",
  ]) {
    expect(
      ObservedContinuationStep.allows({
        ...continuationMember,
        kind: ordinaryKind,
      }),
    ).toBe(false);
  }
});

test("continuation work step uses the 8192-byte UTF-8 limit", () => {
  const base = {
    ...continuationWork,
    kind: "continue_settle_suggestion",
    materialDigest: "1".repeat(64),
    inputDigest: "2".repeat(64),
    attemptId: "3".repeat(64),
    resultKind: "ready",
    usage: {
      kind: "known",
      inputTokens: 4,
      outputTokens: 6,
      totalTokens: 10,
    },
    text: "",
  };
  const emptyTextBytes = new TextEncoder().encode(
    JSON.stringify(base),
  ).byteLength;
  const extraBytes = MAX_OBSERVED_STEP_BYTES - emptyTextBytes;
  const exactStep = {
    ...base,
    text: "界".repeat(Math.floor(extraBytes / 3)) + "x".repeat(extraBytes % 3),
  };
  expect(exactStep.text.length).toBeLessThanOrEqual(4000);
  expect(new TextEncoder().encode(JSON.stringify(exactStep)).byteLength).toBe(
    MAX_OBSERVED_STEP_BYTES,
  );
  expect(ObservedContinuationStep.allows(exactStep)).toBe(true);
  expect(
    ObservedContinuationStep.allows({
      ...exactStep,
      text: `${exactStep.text}x`,
    }),
  ).toBe(false);
});

test("continuation result variants remain compact and strict", () => {
  const contextVerified = {
    kind: "context_verified",
    continuationId: continuationMember.continuationId,
    proofDigest: "a".repeat(64),
  };
  const sealed = {
    kind: "new_sealed",
    workKey: continuationWork.workKey,
    snapshotId: "b".repeat(64),
    sourceRefId: "source-a",
    semanticDigest: continuationMember.semanticDigest,
    parentGeneration: 1,
    originalMessageAtExact: "2026-10-07T11:00:00.000000001Z",
    occurredAt: "2026-10-07T11:00:00.000Z",
    sourceStartAt: "2026-10-07T10:00:00.000Z",
    sourceEndAt: "2026-10-07T12:00:00.000Z",
    fundingClaimId: "c".repeat(64),
  };
  const knownWork = {
    kind: "known_work",
    continuationId: continuationMember.continuationId,
    sealed,
    classification: {
      kind: "classified",
      receiptId: "d".repeat(64),
      effectiveReplyable: true,
    },
  };
  const suggestionReceipt = {
    kind: "group_receipt",
    receiptId: "e".repeat(64),
    attemptId: "f".repeat(64),
    disposition: "published",
    resultDigest: "0".repeat(64),
  };

  for (const [schema, result] of [
    [ContinuedContextVerified, contextVerified],
    [ContinuedKnownWork, knownWork],
    [ContinuedSuggestionReceipt, suggestionReceipt],
  ] as const) {
    expect(schema.allows(result)).toBe(true);
    expect(
      new TextEncoder().encode(JSON.stringify(result)).byteLength,
    ).toBeLessThanOrEqual(MAX_OBSERVED_READ_BYTES);
    expect(schema.allows({ ...result, extra: true })).toBe(false);
  }
  expect(
    ContinuedKnownWork.allows({ ...knownWork, classification: undefined }),
  ).toBe(false);
  expect(
    ContinuedSuggestionReceipt.allows({
      ...suggestionReceipt,
      disposition: "failed",
    }),
  ).toBe(false);
});

test("observed-work step union accepts its exact variants and rejects untagged data", () => {
  const deadlineAt = "2026-10-03T01:02:03.123Z";
  const attempt = "e".repeat(64);
  const input = "f".repeat(64);
  const validSteps = [
    sealStep,
    { ...workIdentity, kind: "prior_heads" },
    {
      ...workIdentity,
      kind: "reserve_extraction",
      inputDigest: input,
      deadlineAt,
    },
    {
      ...workIdentity,
      kind: "settle_extraction",
      attemptId: attempt,
      inputDigest: input,
      resultKind: "candidate",
      usage: {
        kind: "known",
        inputTokens: 4,
        outputTokens: 6,
        totalTokens: 10,
      },
    },
    {
      ...workIdentity,
      kind: "settle_classification",
      attemptId: attempt,
      inputDigest: input,
      resultKind: "classified",
      usage: { kind: "not_requested" },
    },
    {
      ...workIdentity,
      kind: "commit_extraction",
      attemptId: attempt,
      inputDigest: input,
      candidate: extractionCandidate,
    },
    {
      ...workIdentity,
      kind: "commit_extraction",
      attemptId: attempt,
      inputDigest: input,
      candidate: null,
    },
    {
      ...workIdentity,
      kind: "reserve_classification",
      classificationRevision: "revision-a",
      inputDigest: input,
      deadlineAt,
    },
    {
      ...workIdentity,
      kind: "commit_classification",
      attemptId: attempt,
      inputDigest: input,
      classificationRevision: "revision-a",
      replyable: false,
    },
  ];
  for (const step of validSteps)
    expect(ObservedWorkStep.allows(step)).toBe(true);

  expect(ObservedWorkStep.allows({ ...sealStep, unexpected: true })).toBe(
    false,
  );
  expect(ObservedWorkStep.allows({ ...sealStep, rawMessage: "private" })).toBe(
    false,
  );
  expect(
    ObservedWorkStep.allows({
      ...workIdentity,
      kind: "commit_extraction",
      attemptId: attempt,
      inputDigest: input,
    }),
  ).toBe(false);
  expect(
    ObservedWorkStep.allows({
      ...workIdentity,
      kind: "commit_extraction",
      attemptId: attempt,
      inputDigest: input,
      candidate: null,
      rawMessage: "private",
    }),
  ).toBe(false);
  expect(
    ObservedWorkStep.allows({
      ...workIdentity,
      kind: "settle_extraction",
      attemptId: attempt,
      inputDigest: input,
      resultKind: "candidate",
      usage: {
        kind: "known",
        inputTokens: 4,
        outputTokens: 6,
        totalTokens: 11,
      },
    }),
  ).toBe(false);
  expect(
    ObservedWorkStep.allows({
      ...workIdentity,
      kind: "settle_extraction",
      attemptId: attempt,
      inputDigest: input,
      resultKind: "candidate",
      usage: {
        kind: "known",
        inputTokens: Number.MAX_SAFE_INTEGER,
        outputTokens: 1,
        totalTokens: Number.MAX_SAFE_INTEGER,
      },
    }),
  ).toBe(false);
  expect(
    ObservedWorkStep.allows({
      ...workIdentity,
      kind: "prior_heads",
      attemptId: attempt,
    }),
  ).toBe(false);
});

test("observed-work step enforces member counts and the outer UTF-8 byte cap", () => {
  expect(
    ObservedWorkStep.allows({ ...sealStep, eligibleMemberIndices: [] }),
  ).toBe(false);
  expect(
    ObservedWorkStep.allows({
      ...sealStep,
      eligibleMemberIndices: Array(101).fill(0),
    }),
  ).toBe(false);
  expect(ObservedWorkStep.allows({ ...sealStep, memberIndex: 100 })).toBe(
    false,
  );

  const boundaryCandidate = {
    ...extractionCandidate,
    content: "x".repeat(8192),
  };
  expect(MemoryExtractionCandidate.allows(boundaryCandidate)).toBe(true);
  const oversizedStep = {
    ...workIdentity,
    kind: "commit_extraction",
    attemptId: "e".repeat(64),
    inputDigest: "f".repeat(64),
    candidate: boundaryCandidate,
  };
  expect(ObservedWorkStep.allows(oversizedStep)).toBe(false);

  const maximumSources = {
    ...extractionCandidate,
    sourceRefIds: Array.from(
      { length: 100 },
      (_unused, index) => `source-${index}`,
    ),
  };
  expect(MemoryExtractionCandidate.allows(maximumSources)).toBe(true);
  expect(
    MemoryExtractionCandidate.allows({
      ...maximumSources,
      sourceRefIds: [...maximumSources.sourceRefIds, "source-over-limit"],
    }),
  ).toBe(false);
  expect(
    ObservedWorkStep.allows({
      ...workIdentity,
      kind: "commit_extraction",
      attemptId: "e".repeat(64),
      inputDigest: "f".repeat(64),
      candidate: maximumSources,
    }),
  ).toBe(true);

  const stepWithoutContent = {
    ...workIdentity,
    kind: "commit_extraction",
    attemptId: "e".repeat(64),
    inputDigest: "f".repeat(64),
    candidate: { ...extractionCandidate, content: "" },
  };
  const contentAtStepLimit = {
    ...stepWithoutContent,
    candidate: {
      ...stepWithoutContent.candidate,
      content: "x".repeat(
        MAX_OBSERVED_STEP_BYTES -
          new TextEncoder().encode(JSON.stringify(stepWithoutContent))
            .byteLength,
      ),
    },
  };
  expect(
    new TextEncoder().encode(JSON.stringify(contentAtStepLimit)).byteLength,
  ).toBe(MAX_OBSERVED_STEP_BYTES);
  expect(ObservedWorkStep.allows(contentAtStepLimit)).toBe(true);
  expect(
    ObservedWorkStep.allows({
      ...contentAtStepLimit,
      candidate: {
        ...contentAtStepLimit.candidate,
        content: `${contentAtStepLimit.candidate.content}x`,
      },
    }),
  ).toBe(false);
});

test("observed work results keep sealed identity and outcome metadata strict", () => {
  const sealed = {
    kind: "new_sealed",
    workKey: "a".repeat(64),
    snapshotId: "b".repeat(64),
    sourceRefId: "source-a",
    semanticDigest: "c".repeat(64),
    parentGeneration: 1,
    originalMessageAtExact: "2026-10-03T01:02:03.000000001Z",
    occurredAt: "2026-10-03T01:02:03.123Z",
    sourceStartAt: "2026-10-03T01:00:00.000Z",
    sourceEndAt: "2026-10-03T02:00:00.000Z",
    fundingClaimId: "d".repeat(64),
  };
  expect(SealedObservedWork.allows(sealed)).toBe(true);
  expect(
    SealedObservedWork.allows({
      ...sealed,
      kind: "reused_complete",
      rawMessage: "private",
    }),
  ).toBe(false);
  expect(SealedObservedWork.allows({ ...sealed, sourceRefId: "" })).toBe(false);

  const attempt = "e".repeat(64);
  const key = "f".repeat(64);
  const digestValue = "0".repeat(64);
  expect(
    ObservedAttemptResult.allows({
      kind: "reserved",
      attemptId: attempt,
      workKey: key,
      fundingClaimId: digestValue,
      inputDigest: digestValue,
    }),
  ).toBe(true);
  expect(
    ObservedAttemptResult.allows({
      kind: "existing_pending",
      attemptId: attempt,
      workKey: key,
      fundingClaimId: digestValue,
      inputDigest: digestValue,
    }),
  ).toBe(true);
  expect(
    ObservedAttemptResult.allows({
      kind: "reused_complete",
      attemptId: attempt,
      receiptId: "receipt-a",
    }),
  ).toBe(true);
  expect(ObservedAttemptResult.allows({ kind: "pending" })).toBe(true);
  expect(ObservedAttemptResult.allows({ kind: "pending", workKey: key })).toBe(
    false,
  );
  expect(
    ObservedAttemptResult.allows({
      kind: "reserved",
      attemptId: attempt,
      workKey: key,
      fundingClaimId: digestValue,
      inputDigest: digestValue,
      rawMessage: "private",
    }),
  ).toBe(false);

  expect(
    ObservedClassificationResult.allows({
      kind: "classified",
      receiptId: attempt,
      effectiveReplyable: true,
    }),
  ).toBe(true);
  expect(
    ObservedClassificationResult.allows({
      kind: "classified",
      receiptId: "receipt-a",
      effectiveReplyable: true,
    }),
  ).toBe(false);
  expect(ObservedClassificationResult.allows({ kind: "conflict" })).toBe(true);
  expect(
    ObservedClassificationResult.allows({
      kind: "pending",
      receiptId: attempt,
    }),
  ).toBe(false);

  expect(
    ObservedEffectResult.allows({ kind: "committed", receiptId: "receipt-a" }),
  ).toBe(true);
  expect(ObservedEffectResult.allows({ kind: "settled" })).toBe(true);
  expect(
    ObservedEffectResult.allows({ kind: "committed", receiptId: attempt }),
  ).toBe(true);
  expect(
    ObservedEffectResult.allows({ kind: "committed", receiptId: "" }),
  ).toBe(false);
});

test("prior heads enforce source references, member bounds, strict fields, and 256 KiB", () => {
  const prior = {
    kind: "prior_heads",
    workKey: "a".repeat(64),
    memories: [],
    calendarEntries: [],
  };
  expect(ObservedPriorHeads.allows(prior)).toBe(true);
  expect(ObservedPriorHeads.allows({ ...prior, rawMessage: "private" })).toBe(
    false,
  );

  const memory = {
    id: "memory-a",
    connectionId: "connection-a",
    chat,
    content: "prior memory",
    recordedAt: "2026-10-03T01:02:03.123Z",
    sourceStartAt: "2026-10-03T01:00:00.000Z",
    sourceEndAt: "2026-10-03T02:00:00.000Z",
    extractionVersion: "extract-v1",
    sourceRefIds: ["source-a"],
    calendarHeadIds: [],
    superseded: false,
    sourceInvalid: false,
  };
  expect(
    ObservedPriorHeads.allows({
      ...prior,
      memories: [{ ...memory, sourceRefIds: [] }],
    }),
  ).toBe(false);
  expect(
    ObservedPriorHeads.allows({
      ...prior,
      memories: [{ ...memory, sourceRefIds: Array(101).fill("source-a") }],
    }),
  ).toBe(false);
  expect(
    ObservedPriorHeads.allows({ ...prior, memories: Array(101).fill(memory) }),
  ).toBe(false);

  const eligibleAtLimit = {
    ...sealStep,
    eligibleMemberIndices: Array.from(
      { length: 100 },
      (_unused, index) => index,
    ),
  };
  expect(ObservedWorkStep.allows(eligibleAtLimit)).toBe(true);

  const baseMemory = { ...memory, content: "" };
  const basePayload = { ...prior, memories: [baseMemory] };
  const baseBytes = new TextEncoder().encode(
    JSON.stringify(basePayload),
  ).byteLength;
  const exactBudget = {
    ...prior,
    memories: [{ ...memory, content: "x".repeat(256 * 1024 - baseBytes) }],
  };
  expect(ObservedPriorHeads.allows(exactBudget)).toBe(true);
  expect(
    ObservedPriorHeads.allows({
      ...prior,
      memories: [
        { ...memory, content: `${exactBudget.memories[0]!.content}x` },
      ],
    }),
  ).toBe(false);
});

test("suggestion work steps accept exact variants and validate known usage sums", () => {
  const attempt = "b".repeat(64);
  const input = "c".repeat(64);
  const classificationReceiptId = "d".repeat(64);
  const materialDigest = "e".repeat(64);
  const common = {
    ...workIdentity,
    classificationReceiptId,
  };
  const settled = {
    ...workIdentity,
    attemptId: attempt,
    inputDigest: input,
    resultKind: "ready",
  };
  const validSteps = [
    { ...common, kind: "group_material" },
    {
      ...common,
      kind: "reserve_suggestion",
      materialDigest,
      inputDigest: input,
      deadlineAt: "2026-10-03T01:02:03.123Z",
    },
    {
      ...settled,
      kind: "settle_suggestion",
      usage: {
        kind: "known",
        inputTokens: 12,
        outputTokens: 8,
        totalTokens: 20,
      },
    },
    {
      ...common,
      kind: "finalize",
      materialDigest,
      attemptId: attempt,
      inputDigest: input,
      text: "Synthetic reply suggestion",
    },
    {
      ...common,
      kind: "finalize",
      materialDigest,
      attemptId: attempt,
      inputDigest: input,
      text: null,
    },
  ];
  for (const step of validSteps)
    expect(ObservedWorkStep.allows(step)).toBe(true);

  expect(ObservedWorkStep.allows({ ...validSteps[0], unexpected: true })).toBe(
    false,
  );
  expect(
    ObservedWorkStep.allows({
      ...validSteps[1],
      unsupportedCoverage: "unavailable",
    }),
  ).toBe(false);
  expect(
    ObservedWorkStep.allows({
      ...validSteps[2],
      usage: {
        kind: "known",
        inputTokens: 12,
        outputTokens: 8,
        totalTokens: 21,
      },
    }),
  ).toBe(false);
  expect(
    ObservedWorkStep.allows({
      ...validSteps[2],
      usage: {
        kind: "known",
        inputTokens: Number.MAX_SAFE_INTEGER,
        outputTokens: 1,
        totalTokens: Number.MAX_SAFE_INTEGER,
      },
    }),
  ).toBe(false);
  expect(ObservedWorkStep.allows({ ...validSteps[3], text: "" })).toBe(false);
  expect(
    ObservedWorkStep.allows({ ...validSteps[3], classificationReceiptId: "" }),
  ).toBe(false);
});

test("group material is strict, bounded, and reports unsupported coverage as zero", () => {
  const material = {
    kind: "group_material",
    workKey: "a".repeat(64),
    classificationReceiptId: "b".repeat(64),
    effectiveReplyable: true,
    materialDigest: "c".repeat(64),
    target: {
      groupId: "group-a",
      targetKey: "target-a",
      mappings: [
        {
          ownerTenantId: "owner-a",
          chatKey: "chat-key-a",
          sourceRefId: "source-a",
        },
      ],
      sourceRevision: "source-v1",
      contextRevision: "context-v1",
      memoryRevision: "memory-v1",
      modelRevision: "model-v1",
      promptRevision: "prompt-v1",
      replyLanguage: "en",
    },
    window: {
      kind: "candidates",
      scope: { actorId: "member-a", groupId: "group-a", accessRevision: 1 },
      candidates: [
        {
          assignmentId: "assignment-a",
          assignmentEpoch: 1,
          ownerTenantId: "owner-a",
          chat,
          memory: {
            id: "memory-a",
            content: "Short shared memory",
            recordedAt: "2026-10-03T01:02:03.123Z",
            sourceStartAt: "2026-10-03T01:00:00.000Z",
            sourceEndAt: "2026-10-03T02:00:00.000Z",
            extractionVersion: "extract-v1",
            sourceRefIds: ["source-a"],
          },
        },
      ],
      coverage: {
        knownChats: 1,
        readyChats: 1,
        visitedChats: 1,
        readChats: 1,
        unavailableChats: 0,
        unvisitedChats: 0,
        furtherMemoryPages: 0,
        overBudgetChats: 0,
      },
      next: null,
    },
    heads: [
      {
        chat,
        memories: [
          {
            memoryId: "memory-a",
            projectionDigest: "e".repeat(64),
            headDigest: "d".repeat(64),
          },
        ],
      },
    ],
  };
  expect(ObservedGroupMaterial.allows(material)).toBe(true);
  expect(
    ObservedGroupMaterial.allows({ ...material, untrusted: "private" }),
  ).toBe(false);
  expect(
    ObservedGroupMaterial.allows({
      ...material,
      window: {
        ...material.window,
        coverage: { ...material.window.coverage, unavailableChats: 1 },
      },
    }),
  ).toBe(false);
  expect(
    ObservedGroupMaterial.allows({
      ...material,
      window: {
        ...material.window,
        coverage: { ...material.window.coverage, unvisitedChats: 1 },
      },
    }),
  ).toBe(false);
  expect(
    ObservedGroupMaterial.allows({
      ...material,
      window: {
        ...material.window,
        coverage: { ...material.window.coverage, furtherMemoryPages: 1 },
      },
    }),
  ).toBe(false);
  expect(
    ObservedGroupMaterial.allows({
      ...material,
      window: {
        ...material.window,
        coverage: { ...material.window.coverage, overBudgetChats: 1 },
      },
    }),
  ).toBe(false);
  expect(
    ObservedGroupMaterial.allows({
      ...material,
      window: { ...material.window, extra: true },
    }),
  ).toBe(false);
  expect(
    ObservedGroupMaterial.allows({
      ...material,
      heads: [
        {
          ...material.heads[0]!,
          memories: [{ ...material.heads[0]!.memories[0]!, unknown: "extra" }],
        },
      ],
    }),
  ).toBe(false);

  const memoryProof = (index: number) => ({
    memoryId: `memory-${index}`,
    projectionDigest: "e".repeat(64),
    headDigest: "d".repeat(64),
  });
  const chatProof = (conversationId: string, memories: r<object[]>) => ({
    chat: { ...chat, conversationId },
    memories,
  });
  const eightMemoryHeads = {
    ...material,
    heads: [
      chatProof(
        "chat-eight",
        Array.from({ length: 8 }, (_, index) => memoryProof(index)),
      ),
    ],
  };
  expect(ObservedGroupMaterial.allows(eightMemoryHeads)).toBe(true);
  expect(
    ObservedGroupMaterial.allows({
      ...material,
      heads: [
        chatProof(
          "chat-eight",
          Array.from({ length: 8 }, (_, index) => memoryProof(index)),
        ),
        chatProof("chat-one", [memoryProof(8)]),
      ],
    }),
  ).toBe(false);
  expect(
    ObservedGroupMaterial.allows({
      ...material,
      heads: [chatProof("chat-duplicate", []), chatProof("chat-duplicate", [])],
    }),
  ).toBe(false);

  const candidate = material.window.candidates[0]!;
  const emptyText = {
    ...material,
    window: {
      ...material.window,
      candidates: [
        { ...candidate, memory: { ...candidate.memory, content: "" } },
      ],
    },
  };
  const overhead = new TextEncoder().encode(
    JSON.stringify(emptyText),
  ).byteLength;
  const exactLimit = {
    ...material,
    window: {
      ...material.window,
      candidates: [
        {
          ...candidate,
          memory: {
            ...candidate.memory,
            content:
              "é".repeat(
                Math.floor((MAX_OBSERVED_GROUP_MATERIAL_BYTES - overhead) / 2),
              ) +
              ((MAX_OBSERVED_GROUP_MATERIAL_BYTES - overhead) % 2 === 0
                ? ""
                : "x"),
          },
        },
      ],
    },
  };
  expect(new TextEncoder().encode(JSON.stringify(exactLimit)).byteLength).toBe(
    MAX_OBSERVED_GROUP_MATERIAL_BYTES,
  );
  expect(ObservedGroupMaterial.allows(exactLimit)).toBe(true);
  expect(
    ObservedGroupMaterial.allows({
      ...exactLimit,
      window: {
        ...exactLimit.window,
        candidates: [
          {
            ...exactLimit.window.candidates[0]!,
            memory: {
              ...exactLimit.window.candidates[0]!.memory,
              content: `${exactLimit.window.candidates[0]!.memory.content}x`,
            },
          },
        ],
      },
    }),
  ).toBe(false);
});

test("suggestion attempt results expose only strict statuses and identities", () => {
  for (const kind of [
    "reserved",
    "existing_pending",
    "group_complete",
  ] as const) {
    expect(
      ObservedSuggestionAttempt.allows({
        kind,
        attemptId: "a".repeat(64),
        inputDigest: "b".repeat(64),
      }),
    ).toBe(true);
  }
  expect(
    ObservedSuggestionAttempt.allows({
      kind: "reserved",
      attemptId: "a".repeat(64),
      inputDigest: "b".repeat(64),
      publicationId: "published-id",
    }),
  ).toBe(false);
  expect(
    ObservedSuggestionAttempt.allows({
      kind: "group_complete",
      attemptId: "a".repeat(64),
    }),
  ).toBe(false);
  expect(
    ObservedSuggestionAttempt.allows({
      kind: "unknown",
      attemptId: "a".repeat(64),
      inputDigest: "b".repeat(64),
    }),
  ).toBe(false);
});
