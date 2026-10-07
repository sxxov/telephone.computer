import { expect, test, vi } from "bun:test";
import { createHash } from "node:crypto";
import { IngestResource, type IngestScope } from "@telephone/contracts/control";
import {
  LocalOwnerContextResult,
  LocalContextFound,
  type LocalContextSource,
} from "@telephone/contracts/context";
import {
  IngestSocketGrant,
  RecordReceivedManifest,
  UploadObservationBody,
} from "@telephone/contracts/ingest";
import {
  AcceptedPaidChatTerminal,
  ObservedAttemptResult,
  ObservedClassificationResult,
  ObservedEffectResult,
  ObservedGroupMaterial,
  ObservedPriorHeads,
  ObservedSuggestionAttempt,
  ObservedWorkStep,
  ObservedContinuationStep,
  ContinuedContextVerified,
  ContinuedKnownWork,
  ContinuedSuggestionReceipt,
  SealedObservedWork,
  type ObservedContinuationStep as ContinuationStep,
  type ObservedWorkStep as WorkStep,
} from "@telephone/contracts/observed-work";
import { canonicalChatKey } from "@telephone/contracts/source";
import {
  processObservedWork,
  processContinuedObservedWork,
  type ContinuedObservedWorkerJob,
  type ObservedWorkerJob,
} from "../../packages/ingest/src/observed-work.js";
import type { ContextOwnedResult } from "../../packages/ingest/src/server.js";
import type { OpenAIRequest } from "../../packages/suggest/src/openai-responses.js";

// These coordinator tests use strict synthetic RPC fixtures. They do not prove
// storage/control authorization or a complete native-to-server vertical flow.

const hash = "a".repeat(64);
const chat = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
} as const;
const source: LocalContextSource = {
  chat,
  messageId: "message-a",
  partId: "part-a",
};
const sourceB: LocalContextSource = {
  chat,
  messageId: "message-b",
  partId: "part-b",
};
const localConnectionId = "0123456789abcdef0123456789abcdef0123456789abcdef";
const generation = "abcdef0123456789abcdef0123456789abcdef0123456789";
const sourceTime = "2026-10-02T05:00:00.123456789Z";
const observedAt = "2026-10-02T05:01:00.987654321Z";
const text = "Are we still meeting Friday?";
const proof = {
  grantId: "context-grant-a",
  socketId: "context-socket-a",
  callId: "context-call-a",
  ordinal: 1,
  requestDigest: hash,
  resultDigest: "b".repeat(64),
};
const resource = IngestResource.assert({
  slotId: "slot-a",
  workerId: "worker-a",
  machineId: "machine-a",
  volumeId: "volume-a",
  resourceGeneration: 1,
});
const scope: IngestScope = {
  actorId: "owner-a",
  sessionId: "session-a",
  registrationId: "registration-a",
  sourceLinkId: "source-link-a",
  ownerConnectionId: "owner-connection-a",
  connectionId: localConnectionId,
  connectionGeneration: generation,
  linkEpoch: generation,
  groupId: "group-a",
  chat,
  accessRevision: 1,
  ruleRevision: 1,
  assignmentId: "assignment-a",
  assignmentEpoch: 1,
};
const grant = IngestSocketGrant.assert({
  scope,
  resource,
  reservationId: "reservation-a",
  reservationUntil: "2026-10-03T05:00:00.000Z",
  workerFence: 1,
  grantId: "upload-grant-a",
  socketId: "upload-socket-a",
  socketUntil: "2026-10-02T06:00:00.000Z",
});
const member = {
  kind: "message" as const,
  sequence: "1",
  eventId: "event-a",
  observedAt,
  source,
  sourceTimestamp: sourceTime,
  originalMessageAt: sourceTime,
  senderId: "sender-a",
  text,
};
const memberB = {
  ...member,
  sequence: "2",
  eventId: "event-b",
  source: sourceB,
  text: "Let's meet at five.",
};
const body = UploadObservationBody.assert({
  version: 2,
  connectionId: localConnectionId,
  connectionGeneration: generation,
  chat,
  after: "0",
  through: "1",
  observations: [member],
});
const { senderId: _senderId, text: _memberText, ...receivedMember } = member;
const manifest = RecordReceivedManifest.assert({
  claimId: "claim-a",
  grant,
  declaration: {
    version: 1,
    kind: "declare",
    operationId: "stage-op-a",
    batchId: "batch-a",
    leaseId: "lease-a",
    leaseGeneration: 0,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "1",
    windowIdentityDigest: hash,
    subsetAfter: "0",
    subsetThrough: "1",
    encoderVersion: 1,
    bodySha256: "b".repeat(64),
    bodyBytes: 512,
    observationCount: 1,
  },
  members: [receivedMember],
});
const acceptedTerminal = AcceptedPaidChatTerminal.assert({
  version: 1,
  kind: "committed",
  disposition: "complete_for_job",
  historyCoverage: "local_partial",
  lookupDigest: "6".repeat(64),
  bindingDigest: "7".repeat(64),
  observationCount: 1,
  memberDigest: "8".repeat(64),
  candidateId: "9".repeat(64),
  candidateDigest: "a".repeat(64),
  acceptanceId: "b".repeat(64),
  acceptanceDigest: "c".repeat(64),
  acceptedAt: "2026-10-02T05:02:00.000Z",
});
const job: ObservedWorkerJob = {
  manifest,
  body,
  eligibleMemberIndices: [0],
  deadline: performance.now() + 60_000,
};
function twoMemberJob(crossDay = false): ObservedWorkerJob {
  const observations = [
    member,
    crossDay
      ? {
          ...memberB,
          sourceTimestamp: "2026-10-03T05:00:00.123456789Z",
          originalMessageAt: "2026-10-03T05:00:00.123456789Z",
        }
      : memberB,
  ];
  const twoBody = UploadObservationBody.assert({
    ...body,
    through: "2",
    observations,
  });
  const receivedMembers = observations.map((item: r<typeof member>) => {
    const { senderId: _senderId, text: _text, ...received } = item;
    return received;
  });
  const twoManifest = RecordReceivedManifest.assert({
    ...manifest,
    declaration: {
      ...manifest.declaration,
      windowThrough: "2",
      subsetThrough: "2",
      observationCount: 2,
    },
    members: receivedMembers,
  });
  return {
    manifest: twoManifest,
    body: twoBody,
    eligibleMemberIndices: [0, 1],
    deadline: performance.now() + 60_000,
  };
}
function manyMemberJob(count: number): ObservedWorkerJob {
  const observations = Array.from({ length: count }, (_, index) => ({
    ...member,
    sequence: String(index + 1),
    eventId: `event-${index + 1}`,
    source: {
      chat,
      messageId: `message-${index + 1}`,
      partId: `part-${index + 1}`,
    },
    text: `Message ${index + 1}`,
  }));
  const through = String(count);
  return {
    body: UploadObservationBody.assert({ ...body, through, observations }),
    manifest: RecordReceivedManifest.assert({
      ...manifest,
      declaration: {
        ...manifest.declaration,
        windowThrough: through,
        subsetThrough: through,
        observationCount: count,
      },
      members: observations.map((item: r<typeof member>) => {
        const { senderId: _senderId, text: _text, ...received } = item;
        return received;
      }),
    }),
    eligibleMemberIndices: Array.from({ length: count }, (_, index) => index),
    deadline: performance.now() + 60_000,
  };
}
const parsedContextResult = LocalOwnerContextResult.assert({
  version: 1,
  connectionId: localConnectionId,
  generation,
  accountId: chat.accountId,
  chat,
  requestedThroughSequence: null,
  kind: "ids",
  status: "ok",
  throughSequence: "1",
  coverage: "local_partial",
  items: [
    {
      requested: source,
      status: "found",
      row: {
        status: "found",
        rowKind: "event",
        sequence: "1",
        source,
        eventSourceTime: sourceTime,
        observedAt,
        originalMessageAt: sourceTime,
        text,
        mediaPresent: false,
        replyTo: null,
      },
    },
  ],
});
if (parsedContextResult.kind !== "ids" || parsedContextResult.status !== "ok")
  throw new Error("Expected successful ID context result");
const ownedContext: ContextOwnedResult = {
  kind: "local_partial",
  result: parsedContextResult,
  proof,
};

function contextFor(requested: r<LocalContextSource>): ContextOwnedResult {
  const second = requested.messageId === sourceB.messageId;
  const generatedSequence = /^message-(\d+)$/.exec(requested.messageId)?.[1];
  const sequence =
    generatedSequence ?? (second ? memberB.sequence : member.sequence);
  const selectedText = generatedSequence
    ? `Message ${generatedSequence}`
    : second
      ? memberB.text
      : member.text;
  const parsed = LocalOwnerContextResult.assert({
    ...parsedContextResult,
    items: [
      {
        requested,
        status: "found",
        row: {
          status: "found",
          rowKind: "event",
          sequence,
          source: requested,
          eventSourceTime: sourceTime,
          observedAt,
          originalMessageAt: sourceTime,
          text: selectedText,
          mediaPresent: false,
          replyTo: null,
        },
      },
    ],
  });
  if (parsed.kind !== "ids" || parsed.status !== "ok")
    throw new Error("Expected successful ID context result");
  return {
    kind: "local_partial",
    result: parsed,
    proof: {
      ...proof,
      callId: generatedSequence
        ? `context-call-${generatedSequence}`
        : second
          ? "context-call-b"
          : proof.callId,
    },
  };
}

type HarnessOptions = {
  sealedKind?: "new_sealed" | "reused_complete";
  classification?: "reserved" | "classified";
  replyable?: boolean;
  suggestion?: "reserved" | "existing_pending" | "group_complete";
  crashCut?:
    | "extraction_missing_receipt"
    | "extraction_lost_ack"
    | "classification_missing_receipt"
    | "classification_lost_ack"
    | "suggestion_missing_receipt"
    | "suggestion_lost_ack";
  reserveGate?: () => Promise<void>;
  reserveEntered?: () => void;
  finalization?: "member_committed" | "accepted_terminal";
  expireDuringFinalize?: boolean;
};

function groupMaterial(
  workKey: string,
  receiptId: string,
  replyable: boolean,
): ReturnType<typeof ObservedGroupMaterial.assert> {
  return ObservedGroupMaterial.assert({
    kind: "group_material",
    workKey,
    classificationReceiptId: receiptId,
    effectiveReplyable: replyable,
    materialDigest: "c".repeat(64),
    target: {
      groupId: "group-a",
      targetKey: "target-a",
      mappings: [
        {
          ownerTenantId: scope.actorId,
          chatKey: canonicalChatKey(chat),
          sourceRefId: "source-ref-a",
        },
      ],
      sourceRevision: "source-revision-a",
      contextRevision: "context-revision-a",
      memoryRevision: "memory-revision-a",
      modelRevision: "model-revision-a",
      promptRevision: "prompt-revision-a",
      replyLanguage: "en",
    },
    window: {
      kind: "candidates",
      scope: { actorId: scope.actorId, groupId: "group-a", accessRevision: 1 },
      candidates: [],
      coverage: {
        knownChats: 0,
        readyChats: 0,
        visitedChats: 0,
        readChats: 0,
        unavailableChats: 0,
        unvisitedChats: 0,
        furtherMemoryPages: 0,
        overBudgetChats: 0,
      },
      next: null,
    },
    heads: [{ chat, memories: [] }],
  });
}

function continuedGroupMaterial(
  workKey: string,
  receiptId: string,
): ReturnType<typeof ObservedGroupMaterial.assert> {
  const base = groupMaterial(workKey, receiptId, true);
  const memory = (id: string, content: string) => ({
    id,
    content,
    recordedAt: "2026-10-02T05:02:00.000Z",
    sourceStartAt: "2026-10-02T00:00:00.000Z",
    sourceEndAt: "2026-10-03T00:00:00.000Z",
    extractionVersion: "extract-v1",
    sourceRefIds: ["source-ref-a"],
  });
  const first = memory("memory-a", "The team meets Friday.");
  const second = memory("memory-b", "The venue is near the station.");
  const proof = (memoryId: string, projection: string, head: string) => ({
    memoryId,
    projectionDigest: projection.repeat(64),
    headDigest: head.repeat(64),
  });
  return ObservedGroupMaterial.assert({
    ...base,
    window: {
      ...base.window,
      candidates: [
        {
          assignmentId: "assignment-a",
          assignmentEpoch: 1,
          ownerTenantId: scope.actorId,
          chat,
          memory: first,
        },
        {
          assignmentId: "assignment-a",
          assignmentEpoch: 1,
          ownerTenantId: scope.actorId,
          chat,
          memory: second,
        },
      ],
      coverage: {
        ...base.window.coverage,
        knownChats: 1,
        readyChats: 1,
        visitedChats: 1,
        readChats: 1,
      },
    },
    heads: [
      {
        chat,
        memories: [proof(first.id, "a", "c"), proof(second.id, "b", "d")],
      },
    ],
  });
}

function foundRowDigest(row: r<LocalContextFound>): string {
  return createHash("sha256")
    .update("telephone.continuation-found-row.v1\0")
    .update(
      JSON.stringify([
        row.status,
        row.rowKind,
        row.sequence,
        [
          row.source.chat.network,
          row.source.chat.accountId,
          row.source.chat.conversationId,
          row.source.messageId,
          row.source.partId,
          row.source.revisionId ?? null,
        ],
        row.eventSourceTime,
        row.observedAt,
        row.originalMessageAt,
        row.text,
        row.mediaPresent,
        row.replyTo === null
          ? null
          : [
              row.replyTo.chat.network,
              row.replyTo.chat.accountId,
              row.replyTo.chat.conversationId,
              row.replyTo.messageId,
              row.replyTo.partId ?? null,
              row.replyTo.revisionId ?? null,
            ],
      ]),
    )
    .digest("hex");
}

function harness(options: r<HarnessOptions> = {}) {
  const steps: WorkStep[] = [];
  const trace: string[] = [];
  const providerTasks = new Set<Promise<void>>();
  const sealedKind = options.sealedKind ?? "new_sealed";
  const replyable = options.replyable ?? true;
  const classificationMode = options.classification ?? "reserved";
  const suggestionMode = options.suggestion ?? "reserved";
  const workKey = "d".repeat(64);
  const sourceRefId = "source-ref-a";
  const classificationReceiptId = "e".repeat(64);
  const classificationAttemptId = "f".repeat(64);
  const extractionAttemptId = "1".repeat(64);
  let replaying = false;
  let current = true;
  const contextSources: LocalContextSource[] = [];
  const rpc = async (proposed: r<WorkStep>): Promise<unknown> => {
    const step = ObservedWorkStep.assert(proposed);
    steps.push(step);
    trace.push(`rpc:${step.kind}`);
    if (
      step.kind === "reserve_extraction" &&
      options.reserveGate !== undefined
    ) {
      options.reserveEntered?.();
      await options.reserveGate();
    }
    if (replaying) {
      if (
        step.kind === "reserve_extraction" &&
        options.crashCut === "extraction_missing_receipt"
      )
        return ObservedAttemptResult.assert({ kind: "pending" });
      if (
        step.kind === "reserve_extraction" &&
        options.crashCut === "extraction_lost_ack"
      ) {
        trace.push("replay:extraction-receipt:receipt-extraction-a");
        return ObservedAttemptResult.assert({
          kind: "reused_complete",
          attemptId: extractionAttemptId,
          receiptId: "receipt-extraction-a",
        });
      }
      if (
        step.kind === "reserve_classification" &&
        options.crashCut === "classification_missing_receipt"
      )
        return ObservedAttemptResult.assert({ kind: "pending" });
      if (
        step.kind === "reserve_classification" &&
        options.crashCut === "classification_lost_ack"
      ) {
        trace.push(`replay:classification-receipt:${classificationReceiptId}`);
        return ObservedClassificationResult.assert({
          kind: "classified",
          receiptId: classificationReceiptId,
          effectiveReplyable: replyable,
        });
      }
      if (
        step.kind === "reserve_suggestion" &&
        options.crashCut === "suggestion_missing_receipt"
      )
        return ObservedSuggestionAttempt.assert({
          kind: "existing_pending",
          attemptId: "2".repeat(64),
          inputDigest: step.inputDigest,
        });
      if (
        step.kind === "reserve_suggestion" &&
        options.crashCut === "suggestion_lost_ack"
      )
        trace.push(
          `replay:suggestion-attempt:${"2".repeat(64)}:${step.inputDigest}`,
        );
      if (
        step.kind === "reserve_suggestion" &&
        options.crashCut === "suggestion_lost_ack"
      )
        return ObservedSuggestionAttempt.assert({
          kind: "group_complete",
          attemptId: "2".repeat(64),
          inputDigest: step.inputDigest,
        });
    }
    if (
      !replaying &&
      step.kind === "commit_extraction" &&
      (options.crashCut === "extraction_missing_receipt" ||
        options.crashCut === "extraction_lost_ack")
    ) {
      if (options.crashCut === "extraction_lost_ack")
        trace.push("durable:extraction-receipt-exact");
      throw new Error(`simulated ${options.crashCut} crash cut`);
    }
    if (
      !replaying &&
      step.kind === "commit_classification" &&
      (options.crashCut === "classification_missing_receipt" ||
        options.crashCut === "classification_lost_ack")
    ) {
      if (options.crashCut === "classification_lost_ack")
        trace.push("durable:classification-receipt-exact");
      throw new Error(`simulated ${options.crashCut} crash cut`);
    }
    if (
      !replaying &&
      step.kind === "finalize" &&
      (options.crashCut === "suggestion_missing_receipt" ||
        options.crashCut === "suggestion_lost_ack")
    ) {
      if (options.crashCut === "suggestion_lost_ack")
        trace.push("durable:suggestion-publication-exact");
      throw new Error(`simulated ${options.crashCut} crash cut`);
    }
    if (step.kind === "seal") {
      expect(step.context.callId.startsWith("context-call-")).toBe(true);
      const memberIndex = step.memberIndex;
      return SealedObservedWork.assert({
        kind: sealedKind,
        workKey: memberIndex === 0 ? workKey : "c".repeat(64),
        snapshotId: memberIndex === 0 ? "3".repeat(64) : "4".repeat(64),
        sourceRefId,
        semanticDigest: step.semanticDigest,
        parentGeneration: 1,
        originalMessageAtExact: sourceTime,
        occurredAt: "2026-10-02T05:00:00.123Z",
        sourceStartAt: "2026-10-02T00:00:00.000Z",
        sourceEndAt: "2026-10-03T00:00:00.000Z",
        fundingClaimId: "4".repeat(64),
      });
    }
    if (step.kind === "prior_heads")
      return ObservedPriorHeads.assert({
        kind: "prior_heads",
        workKey: step.workKey,
        memories: [],
        calendarEntries: [],
      });
    if (step.kind === "reserve_extraction")
      return ObservedAttemptResult.assert({
        kind: "reserved",
        attemptId: extractionAttemptId,
        workKey: step.workKey,
        fundingClaimId: "4".repeat(64),
        inputDigest: step.inputDigest,
      });
    if (
      step.kind === "settle_extraction" ||
      step.kind === "settle_classification" ||
      step.kind === "settle_suggestion"
    )
      return ObservedEffectResult.assert({
        kind: "settled",
      });
    if (step.kind === "commit_extraction")
      return ObservedEffectResult.assert({
        kind: "committed",
        receiptId: "receipt-extraction-a",
      });
    if (step.kind === "reserve_classification") {
      if (classificationMode === "classified")
        return ObservedClassificationResult.assert({
          kind: "classified",
          receiptId: classificationReceiptId,
          effectiveReplyable: replyable,
        });
      return ObservedAttemptResult.assert({
        kind: "reserved",
        attemptId: classificationAttemptId,
        workKey: step.workKey,
        fundingClaimId: "4".repeat(64),
        inputDigest: step.inputDigest,
      });
    }
    if (step.kind === "commit_classification")
      return ObservedClassificationResult.assert({
        kind: "classified",
        receiptId: classificationReceiptId,
        effectiveReplyable: replyable,
      });
    if (step.kind === "group_material")
      return groupMaterial(
        step.workKey,
        step.classificationReceiptId,
        replyable,
      );
    if (step.kind === "reserve_suggestion") {
      expect(step.classificationReceiptId).toBe(classificationReceiptId);
      return ObservedSuggestionAttempt.assert({
        kind: suggestionMode,
        attemptId: "2".repeat(64),
        inputDigest: step.inputDigest,
      });
    }
    if (step.kind === "finalize") {
      if (options.expireDuringFinalize) current = false;
      if (options.finalization === "accepted_terminal") return acceptedTerminal;
      const memberIndex = step.memberIndex;
      return {
        kind: "member_committed",
        batchId: step.batchId,
        memberIndex,
        workKey: memberIndex === 0 ? workKey : "c".repeat(64),
        snapshotId: memberIndex === 0 ? "3".repeat(64) : "4".repeat(64),
        terminalId: "9".repeat(64),
      };
    }
    return { kind: "conflict" };
  };
  const request: OpenAIRequest = async (
    url: r<string>,
    init: re<RequestInit>,
  ) => {
    expect(url).toBe("https://api.openai.com/v1/responses");
    const sent = JSON.parse(String(init.body)) as {
      text: { format: { name: string } };
    };
    const name = sent.text.format.name;
    trace.push(`provider:${name}`);
    const textValue =
      name === "memory_extraction_v2"
        ? JSON.stringify({
            candidate: {
              content: "Meeting is Friday.",
              sourceRefIds: [sourceRefId],
              supersedesIds: [],
              calendar: [],
            },
          })
        : name === "replyability_v1"
          ? JSON.stringify({ replyable })
          : JSON.stringify({ text: "Sounds good!" });
    const responseBody = {
      object: "response",
      status: "completed",
      model: "gpt-6-luna",
      output: [
        {
          type: "message",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: textValue }],
        },
      ],
      usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
    };
    return new Response(JSON.stringify(responseBody));
  };
  const process = (
    jobValue: r<ObservedWorkerJob> = job,
    read: r<
      (source: r<LocalContextSource>) => Promise<ContextOwnedResult>
    > = async (requested: r<LocalContextSource>) => {
      contextSources.push(requested);
      return contextFor(requested);
    },
    requestValue: r<OpenAIRequest> = request,
  ) =>
    processObservedWork(
      jobValue,
      "test-key",
      requestValue,
      providerTasks,
      rpc,
      read,
      () => current,
    );
  return {
    process,
    steps,
    trace,
    contextSources,
    providerTasks,
    setReplaying(value: boolean) {
      replaying = value;
    },
    setCurrent(value: boolean) {
      current = value;
    },
  };
}

type ContinuedHarnessOptions = {
  contextProof?: "verified" | "pending";
  knownWork?: "known" | "unknown";
  suggestion?: "reserved" | "group_complete" | "existing_pending";
  deadline?: number;
};

function continuedHarness(options: r<ContinuedHarnessOptions> = {}) {
  const steps: ContinuationStep[] = [];
  const trace: string[] = [];
  const providerTasks = new Set<Promise<void>>();
  const contextSources: LocalContextSource[] = [];
  let current = true;
  const workKey = "d".repeat(64);
  const classificationReceiptId = "e".repeat(64);
  const attemptId = "2".repeat(64);
  const continuationId = "4".repeat(64);
  const deadline = options.deadline ?? performance.now() + 60_000;
  const deadlineEpoch = Date.now() + deadline - performance.now();
  const continuedJob: ContinuedObservedWorkerJob = {
    grant,
    continuationId,
    batchId: manifest.declaration.batchId,
    leaseId: "fresh-chat-lease",
    leaseGeneration: 9,
    body,
    deadline,
  };
  const rpc = async (proposed: r<ContinuationStep>): Promise<unknown> => {
    const step = ObservedContinuationStep.assert(proposed);
    steps.push(step);
    trace.push(`rpc:${step.kind}`);
    if (step.kind === "continue_context_proof") {
      expect(step.reservationId).toBe(grant.reservationId);
      expect(step.grantId).toBe(grant.grantId);
      expect(step.socketId).toBe(grant.socketId);
      expect(step.continuationId).toBe(continuationId);
      const read = contextFor(source);
      if (read.kind !== "local_partial")
        throw new Error("Expected local partial context fixture");
      if (read.result.kind !== "ids" || read.result.status !== "ok")
        throw new Error("Expected successful found-row context fixture");
      const found = read.result.items[0];
      if (found === undefined || found.status !== "found")
        throw new Error("Expected found context fixture");
      expect(step.context).toEqual(read.proof);
      expect(step.foundRowDigest).toBe(foundRowDigest(found.row));
      if (options.contextProof === "pending") return { kind: "pending" };
      return ContinuedContextVerified.assert({
        kind: "context_verified",
        continuationId,
        proofDigest: "5".repeat(64),
      });
    }
    if (step.kind === "continue_known_work") {
      if (options.knownWork === "unknown") return { kind: "conflict" };
      return ContinuedKnownWork.assert({
        kind: "known_work",
        continuationId,
        sealed: {
          kind: "reused_complete",
          workKey,
          snapshotId: "3".repeat(64),
          sourceRefId: "source-ref-a",
          semanticDigest: step.semanticDigest,
          parentGeneration: 1,
          originalMessageAtExact: sourceTime,
          occurredAt: "2026-10-02T05:00:00.123Z",
          sourceStartAt: "2026-10-02T00:00:00.000Z",
          sourceEndAt: "2026-10-03T00:00:00.000Z",
          fundingClaimId: "6".repeat(64),
        },
        classification: {
          kind: "classified",
          receiptId: classificationReceiptId,
          effectiveReplyable: true,
        },
      });
    }
    if (step.kind === "continue_group_material") {
      expect(step.groupId).toBe(grant.scope.groupId);
      expect(step.targetChatId).toBe(grant.scope.chat.conversationId);
      expect(step.leaseId).toBe(continuedJob.leaseId);
      expect(step.leaseGeneration).toBe(continuedJob.leaseGeneration);
      const material = continuedGroupMaterial(
        step.workKey,
        step.classificationReceiptId,
      );
      expect(material.window.candidates).toHaveLength(2);
      return material;
    }
    if (step.kind === "continue_reserve_suggestion") {
      expect(Date.parse(step.deadlineAt)).toBeLessThanOrEqual(deadlineEpoch);
      return ObservedSuggestionAttempt.assert({
        kind: options.suggestion ?? "reserved",
        attemptId,
        inputDigest: step.inputDigest,
      });
    }
    if (step.kind === "continue_settle_suggestion") {
      expect(step.attemptId).toBe(attemptId);
      expect(step.text).toBe("Sounds good!");
      return ContinuedSuggestionReceipt.assert({
        kind: "group_receipt",
        receiptId: "7".repeat(64),
        attemptId,
        disposition: "published",
        resultDigest: "8".repeat(64),
      });
    }
    if (step.kind === "continue_finalize") return acceptedTerminal;
    return { kind: "conflict" };
  };
  const request: OpenAIRequest = async (
    url: r<string>,
    init: re<RequestInit>,
  ) => {
    expect(url).toBe("https://api.openai.com/v1/responses");
    const sent = JSON.parse(String(init.body)) as {
      text: { format: { name: string } };
    };
    const name = sent.text.format.name;
    trace.push(`provider:${name}`);
    const responseBody = {
      object: "response",
      status: "completed",
      model: "gpt-6-luna",
      output: [
        {
          type: "message",
          role: "assistant",
          status: "completed",
          content: [
            {
              type: "output_text",
              text: JSON.stringify({ text: "Sounds good!" }),
            },
          ],
        },
      ],
      usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
    };
    return new Response(JSON.stringify(responseBody));
  };
  const process = (
    jobValue: r<ContinuedObservedWorkerJob> = continuedJob,
    read: r<
      (source: r<LocalContextSource>) => Promise<ContextOwnedResult>
    > = async (requested: r<LocalContextSource>) => {
      contextSources.push(requested);
      return contextFor(requested);
    },
  ) =>
    processContinuedObservedWork(
      jobValue,
      "test-key",
      request,
      providerTasks,
      rpc,
      read,
      () => current,
    );
  return {
    process,
    steps,
    trace,
    contextSources,
    providerTasks,
    setCurrent(value: boolean) {
      current = value;
    },
  };
}

test("continued known work verifies fresh context, reuses cached work, and publishes one suggestion", async () => {
  const h = continuedHarness();
  const result = await h.process();
  expect(result).toEqual(acceptedTerminal);
  expect(h.steps.map((step: r<ContinuationStep>) => step.kind)).toEqual([
    "continue_context_proof",
    "continue_known_work",
    "continue_group_material",
    "continue_reserve_suggestion",
    "continue_settle_suggestion",
    "continue_finalize",
  ]);
  const proofStep = h.steps[0];
  if (proofStep?.kind !== "continue_context_proof")
    throw new Error("Expected first continuation step to verify context");
  expect(proofStep.reservationId).toBe(grant.reservationId);
  expect(proofStep.grantId).toBe(grant.grantId);
  expect(proofStep.socketId).toBe(grant.socketId);
  expect(proofStep.continuationId).toBe("4".repeat(64));
  expect(proofStep.batchId).toBe(manifest.declaration.batchId);
  expect(proofStep.memberIndex).toBe(0);
  expect(h.contextSources).toEqual([source]);
  expect(
    h.trace.filter((item: r<string>) => item.startsWith("provider:")),
  ).toEqual(["provider:reply_suggestion_v1"]);
  expect(
    h.steps.some(
      (step: r<ContinuationStep>) => step.kind === "continue_settle_suggestion",
    ),
  ).toBe(true);
  expect(h.steps.at(-1)).toMatchObject({ kind: "continue_finalize" });
  expect(h.providerTasks.size).toBe(0);
});

test("continued existing group completion does not redispatch the suggestion provider", async () => {
  const h = continuedHarness({ suggestion: "group_complete" });
  expect(await h.process()).toEqual(acceptedTerminal);
  expect(h.steps.map((step: r<ContinuationStep>) => step.kind)).toEqual([
    "continue_context_proof",
    "continue_known_work",
    "continue_group_material",
    "continue_reserve_suggestion",
    "continue_finalize",
  ]);
  expect(
    h.trace.filter((item: r<string>) => item.startsWith("provider:")),
  ).toEqual([]);
  expect(h.providerTasks.size).toBe(0);
});

test("continued changed source row, missing proof, or unknown prior work blocks publication", async () => {
  const changed = continuedHarness();
  const changedRow = async (
    requested: r<LocalContextSource>,
  ): Promise<ContextOwnedResult> => {
    const found = contextFor(requested);
    if (found.kind !== "local_partial") return found;
    if (found.result.kind !== "ids" || found.result.status !== "ok")
      return { kind: "unavailable" };
    const item = found.result.items[0];
    if (item === undefined || item.status !== "found") return found;
    const result = LocalOwnerContextResult.assert({
      ...found.result,
      items: [{ ...item, row: { ...item.row, text: "Changed source text." } }],
    });
    if (result.kind !== "ids" || result.status !== "ok")
      return { kind: "unavailable" };
    return {
      ...found,
      result,
    };
  };
  expect(await changed.process(undefined, changedRow)).toBeNull();
  expect(changed.steps).toEqual([]);
  expect(
    changed.trace.filter((item: r<string>) => item.startsWith("provider:")),
  ).toEqual([]);

  const missingProof = continuedHarness({ contextProof: "pending" });
  expect(await missingProof.process()).toBeNull();
  expect(
    missingProof.steps.map((step: r<ContinuationStep>) => step.kind),
  ).toEqual(["continue_context_proof"]);
  expect(
    missingProof.trace.filter((item: r<string>) =>
      item.startsWith("provider:"),
    ),
  ).toEqual([]);

  const unknownPrior = continuedHarness({ knownWork: "unknown" });
  expect(await unknownPrior.process()).toBeNull();
  expect(
    unknownPrior.steps.map((step: r<ContinuationStep>) => step.kind),
  ).toEqual(["continue_context_proof", "continue_known_work"]);
  expect(
    unknownPrior.trace.filter((item: r<string>) =>
      item.startsWith("provider:"),
    ),
  ).toEqual([]);
});

test("continued suggestion deadline prevents provider dispatch", async () => {
  const h = continuedHarness({ deadline: performance.now() - 1000 });
  expect(await h.process()).toBeNull();
  expect(h.steps.map((step: r<ContinuationStep>) => step.kind)).toEqual([
    "continue_context_proof",
    "continue_known_work",
    "continue_group_material",
  ]);
  expect(
    h.trace.filter((item: r<string>) => item.startsWith("provider:")),
  ).toEqual([]);
  expect(h.providerTasks.size).toBe(0);
});

test("reserves each provider effect before dispatch and settles known usage before finalize", async () => {
  const h = harness();
  await h.process();
  expect(h.steps.map((step: r<WorkStep>) => step.kind)).toEqual([
    "seal",
    "prior_heads",
    "reserve_extraction",
    "settle_extraction",
    "commit_extraction",
    "reserve_classification",
    "settle_classification",
    "commit_classification",
    "group_material",
    "reserve_suggestion",
    "settle_suggestion",
    "finalize",
  ]);
  expect(h.trace.indexOf("rpc:reserve_extraction")).toBeLessThan(
    h.trace.indexOf("provider:memory_extraction_v2"),
  );
  expect(h.trace.indexOf("rpc:reserve_classification")).toBeLessThan(
    h.trace.indexOf("provider:replyability_v1"),
  );
  expect(h.trace.indexOf("rpc:reserve_suggestion")).toBeLessThan(
    h.trace.indexOf("provider:reply_suggestion_v1"),
  );
  for (const step of h.steps.filter((item: r<WorkStep>) =>
    item.kind.startsWith("settle_"),
  )) {
    expect(step).toMatchObject({
      usage: {
        kind: "known",
        inputTokens: 10,
        outputTokens: 2,
        totalTokens: 12,
      },
    });
  }
  expect(h.steps.at(-1)).toMatchObject({
    kind: "finalize",
    text: "Sounds good!",
  });
  expect(h.providerTasks.size).toBe(0);
});

test("returns the exact accepted terminal produced by the durable finalize RPC", async () => {
  const h = harness({ finalization: "accepted_terminal" });
  const result = await h.process();
  expect(result).toEqual(acceptedTerminal);
  expect(result).toMatchObject({
    kind: "committed",
    disposition: "complete_for_job",
    historyCoverage: "local_partial",
    observationCount: 1,
  });
  expect(h.steps.at(-1)).toMatchObject({ kind: "finalize" });
});

test("returns null for member-only and unfinished finalization results", async () => {
  const memberOnly = harness();
  expect(await memberOnly.process()).toBeNull();
  expect(memberOnly.steps.at(-1)).toMatchObject({ kind: "finalize" });

  const unfinished = harness({
    sealedKind: "reused_complete",
    classification: "classified",
    suggestion: "existing_pending",
  });
  expect(await unfinished.process()).toBeNull();
  expect(
    unfinished.steps.some((step: r<WorkStep>) => step.kind === "finalize"),
  ).toBe(false);
});

test("returns null when current ownership expires during terminal finalization", async () => {
  const h = harness({
    finalization: "accepted_terminal",
    expireDuringFinalize: true,
  });
  expect(await h.process()).toBeNull();
  expect(h.steps.at(-1)).toMatchObject({ kind: "finalize" });
});

test("prepares every same-day member before publishing any group suggestion", async () => {
  const h = harness();
  await h.process(twoMemberJob());
  expect(
    h.contextSources.map((item: r<LocalContextSource>) => item.messageId),
  ).toEqual([source.messageId, sourceB.messageId]);
  const traceKinds = h.steps.map((step: r<WorkStep>) => step.kind);
  const secondClassification = traceKinds.lastIndexOf("commit_classification");
  const firstGroupMaterial = traceKinds.indexOf("group_material");
  expect(secondClassification).toBeGreaterThan(-1);
  expect(firstGroupMaterial).toBeGreaterThan(secondClassification);
  expect(
    traceKinds.filter((kind: r<WorkStep["kind"]>) => kind === "seal"),
  ).toHaveLength(2);
  expect(
    traceKinds.filter((kind: r<WorkStep["kind"]>) => kind === "finalize"),
  ).toHaveLength(2);
  expect(
    h.trace.filter((item) => item === "provider:memory_extraction_v2"),
  ).toHaveLength(2);
  expect(
    h.trace.filter((item) => item === "provider:replyability_v1"),
  ).toHaveLength(2);
  expect(
    h.trace.filter((item) => item === "provider:reply_suggestion_v1"),
  ).toHaveLength(2);
});

test("cross-day observations process only the first member", async () => {
  const h = harness();
  await h.process(twoMemberJob(true));
  expect(
    h.contextSources.map((item: r<LocalContextSource>) => item.messageId),
  ).toEqual([source.messageId]);
  expect(
    h.steps.filter((step: r<WorkStep>) => step.kind === "seal"),
  ).toHaveLength(1);
  expect(
    h.steps.filter((step: r<WorkStep>) => step.kind === "finalize"),
  ).toHaveLength(1);
});

test("an unavailable ninth context leaves the eight-member prefix pending before group work", async () => {
  const h = harness();
  const requested: LocalContextSource[] = [];
  await h.process(
    manyMemberJob(9),
    async (sourceValue: r<LocalContextSource>) => {
      requested.push(sourceValue);
      return requested.length <= 8
        ? contextFor(sourceValue)
        : { kind: "unavailable" };
    },
  );
  expect(requested).toHaveLength(9);
  expect(
    h.steps.filter((step: r<WorkStep>) => step.kind === "seal"),
  ).toHaveLength(8);
  expect(
    h.steps.filter(
      (step: r<WorkStep>) => step.kind === "commit_classification",
    ),
  ).toHaveLength(8);
  expect(
    h.steps.some((step: r<WorkStep>) => step.kind === "group_material"),
  ).toBe(false);
  expect(h.steps.some((step: r<WorkStep>) => step.kind === "finalize")).toBe(
    false,
  );
});

test("delayed extraction reservation does not restart the captured deadline", async () => {
  let releaseReservation: (() => void) | undefined;
  let markEntered: (() => void) | undefined;
  const reservation = new Promise<void>((resolve: wr<() => void>) => {
    releaseReservation = resolve;
  });
  const entered = new Promise<void>((resolve: wr<() => void>) => {
    markEntered = resolve;
  });
  const h = harness({
    reserveGate: () => reservation,
    reserveEntered: () => markEntered?.(),
  });
  const shortJob = { ...job, deadline: performance.now() + 30 };
  const running = h.process(shortJob);
  await entered;
  await new Promise<void>((resolve: wr<() => void>) => setTimeout(resolve, 40));
  releaseReservation?.();
  await running;
  expect(h.trace).not.toContain("provider:memory_extraction_v2");
  expect(h.providerTasks.size).toBe(0);
  expect(
    h.steps.some((step: r<WorkStep>) => step.kind === "settle_extraction"),
  ).toBe(false);
});

test("timed-out extraction drains before the worker can read the next member", async () => {
  vi.useFakeTimers();
  const h = harness();
  const shortJob = { ...twoMemberJob(), deadline: performance.now() + 100 };
  let resolveResponse: ((response: r<Response>) => void) | undefined;
  let markEntered: (() => void) | undefined;
  const entered = new Promise<void>((resolve: wr<() => void>) => {
    markEntered = resolve;
  });
  const request: OpenAIRequest = async () => {
    markEntered?.();
    return await new Promise<Response>(
      (resolve: wr<(response: r<Response>) => void>) => {
        resolveResponse = resolve;
      },
    );
  };
  try {
    const running = h.process(shortJob, undefined, request);
    await entered;
    expect(h.providerTasks.size).toBe(1);
    vi.advanceTimersByTime(100);
    await running;
    expect(
      h.contextSources.map((item: r<LocalContextSource>) => item.messageId),
    ).toEqual([source.messageId]);
    expect(h.providerTasks.size).toBe(1);
    expect(
      h.steps.some((step: r<WorkStep>) => step.kind === "group_material"),
    ).toBe(false);
    resolveResponse?.(
      new Response(
        JSON.stringify({
          object: "response",
          status: "completed",
          model: "gpt-6-luna",
          output: [],
          usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
        }),
      ),
    );
    await Promise.all([...h.providerTasks]);
    expect(h.providerTasks.size).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("coordinator-only known-usage crash cuts replay pending without negative receipts", async () => {
  const cases = [
    {
      crashCut: "extraction_missing_receipt",
      options: {},
      settlementKind: "settle_extraction",
      providerName: "memory_extraction_v2",
      blockedKind: "reserve_extraction",
    },
    {
      crashCut: "classification_missing_receipt",
      options: { sealedKind: "reused_complete" as const },
      settlementKind: "settle_classification",
      providerName: "replyability_v1",
      blockedKind: "reserve_classification",
    },
    {
      crashCut: "suggestion_missing_receipt",
      options: {
        sealedKind: "reused_complete" as const,
        classification: "classified" as const,
      },
      settlementKind: "settle_suggestion",
      providerName: "reply_suggestion_v1",
      blockedKind: "reserve_suggestion",
    },
  ] as const;

  for (const scenario of cases) {
    const h = harness({ ...scenario.options, crashCut: scenario.crashCut });
    await expect(h.process()).rejects.toThrow(
      `simulated ${scenario.crashCut} crash cut`,
    );
    const settlement = h.steps.find(
      (step: r<WorkStep>) => step.kind === scenario.settlementKind,
    );
    expect(settlement).toMatchObject({
      usage: {
        kind: "known",
        inputTokens: 10,
        outputTokens: 2,
        totalTokens: 12,
      },
    });
    h.setReplaying(true);
    await h.process();

    const blockedAttempt = h.steps
      .filter((step: r<WorkStep>) => step.kind === scenario.blockedKind)
      .at(-1);
    expect(blockedAttempt).toMatchObject({ kind: scenario.blockedKind });
    expect(
      h.trace.filter(
        (item: r<string>) => item === `provider:${scenario.providerName}`,
      ),
    ).toHaveLength(1);
    expect(
      h.steps.some(
        (step: r<WorkStep>) => step.kind === "finalize" && step.text === null,
      ),
    ).toBe(false);
    expect(
      h.steps.some(
        (step: r<WorkStep>) =>
          step.kind === "commit_extraction" && step.candidate === null,
      ),
    ).toBe(false);
  }
});

test("coordinator-only lost extraction commit response reuses the exact receipt", async () => {
  const h = harness({ crashCut: "extraction_lost_ack" });
  await expect(h.process()).rejects.toThrow(
    "simulated extraction_lost_ack crash cut",
  );
  h.setReplaying(true);
  await h.process();
  expect(h.trace).toContain("durable:extraction-receipt-exact");
  expect(h.trace).toContain("replay:extraction-receipt:receipt-extraction-a");
  expect(
    h.trace.filter(
      (item: r<string>) => item === "provider:memory_extraction_v2",
    ),
  ).toHaveLength(1);
  expect(
    h.steps.filter((step: r<WorkStep>) => step.kind === "commit_extraction"),
  ).toHaveLength(1);
});

test("coordinator-only lost classification commit response reuses its exact receipt", async () => {
  const h = harness({
    sealedKind: "reused_complete",
    crashCut: "classification_lost_ack",
  });
  await expect(h.process()).rejects.toThrow(
    "simulated classification_lost_ack crash cut",
  );
  h.setReplaying(true);
  await h.process();
  expect(h.trace).toContain("durable:classification-receipt-exact");
  expect(h.trace).toContain(`replay:classification-receipt:${"e".repeat(64)}`);
  expect(
    h.trace.filter((item: r<string>) => item === "provider:replyability_v1"),
  ).toHaveLength(1);
  expect(
    h.steps.find((step: r<WorkStep>) => step.kind === "group_material"),
  ).toMatchObject({ classificationReceiptId: "e".repeat(64) });
});

test("coordinator-only lost suggestion finalize response keeps the exact attempt", async () => {
  const h = harness({
    sealedKind: "reused_complete",
    classification: "classified",
    crashCut: "suggestion_lost_ack",
  });
  await expect(h.process()).rejects.toThrow(
    "simulated suggestion_lost_ack crash cut",
  );
  const firstAttempt = h.steps.find(
    (step: r<WorkStep>) => step.kind === "reserve_suggestion",
  );
  expect(firstAttempt?.kind).toBe("reserve_suggestion");
  if (firstAttempt?.kind !== "reserve_suggestion")
    throw new Error("Suggestion was not reserved");

  h.setReplaying(true);
  await h.process();
  expect(h.trace).toContain("durable:suggestion-publication-exact");
  expect(h.trace).toContain(
    `replay:suggestion-attempt:${"2".repeat(64)}:${firstAttempt.inputDigest}`,
  );
  expect(
    h.trace.filter(
      (item: r<string>) => item === "provider:reply_suggestion_v1",
    ),
  ).toHaveLength(1);
  const finalizations = h.steps.filter(
    (step: r<WorkStep>) => step.kind === "finalize",
  );
  expect(finalizations).toHaveLength(2);
  expect(finalizations.at(-1)).toMatchObject({
    attemptId: "2".repeat(64),
    inputDigest: firstAttempt.inputDigest,
    text: null,
  });
});

test("reuses a classified result to continue into group suggestions", async () => {
  const h = harness({
    sealedKind: "reused_complete",
    classification: "classified",
  });
  await h.process();
  expect(h.steps.map((step: r<WorkStep>) => step.kind)).toEqual([
    "seal",
    "reserve_classification",
    "group_material",
    "reserve_suggestion",
    "settle_suggestion",
    "finalize",
  ]);
  expect(
    h.trace.filter((item: r<string>) => item.startsWith("provider:")),
  ).toEqual(["provider:reply_suggestion_v1"]);
});

test("negative classification finalizes without dispatching suggestion generation", async () => {
  const h = harness({ replyable: false });
  await h.process();
  expect(
    h.trace.filter((item: r<string>) => item.startsWith("provider:")),
  ).toEqual(["provider:memory_extraction_v2", "provider:replyability_v1"]);
  expect(h.steps.at(-2)).toMatchObject({ kind: "reserve_suggestion" });
  expect(h.steps.at(-1)).toMatchObject({ kind: "finalize", text: null });
  expect(
    h.steps.some((step: r<WorkStep>) => step.kind === "settle_suggestion"),
  ).toBe(false);
});

test("group-complete and existing-pending suggestions do not redispatch", async () => {
  for (const suggestion of ["group_complete", "existing_pending"] as const) {
    const h = harness({
      sealedKind: "reused_complete",
      classification: "classified",
      suggestion,
    });
    await h.process();
    expect(
      h.trace.filter((item: r<string>) => item.startsWith("provider:")),
    ).toEqual([]);
    const reserved = h.steps.find(
      (step: r<WorkStep>) => step.kind === "reserve_suggestion",
    );
    expect(reserved?.kind).toBe("reserve_suggestion");
    if (reserved?.kind !== "reserve_suggestion")
      throw new Error("Suggestion was not reserved");
    if (suggestion === "group_complete") {
      const finalized = h.steps.at(-1);
      expect(finalized).toMatchObject({
        kind: "finalize",
        classificationReceiptId: reserved.classificationReceiptId,
        materialDigest: reserved.materialDigest,
        attemptId: "2".repeat(64),
        inputDigest: reserved.inputDigest,
        text: null,
      });
    } else {
      expect(
        h.steps.some((step: r<WorkStep>) => step.kind === "finalize"),
      ).toBe(false);
    }
  }
});

test("held provider work remains tracked past coordinator deadline and settles unknown usage", async () => {
  vi.useFakeTimers();
  const pendingHarness = harness({
    sealedKind: "reused_complete",
    classification: "reserved",
  });
  const pendingJob = { ...job, deadline: performance.now() + 100 };
  let resolveResponse: ((response: r<Response>) => void) | undefined;
  let providerEntered: (() => void) | undefined;
  const entered = new Promise<void>((resolve: r<() => void>) => {
    providerEntered = resolve;
  });
  const request: OpenAIRequest = async () => {
    providerEntered?.();
    return await new Promise<Response>(
      (resolve: wr<(response: r<Response>) => void>) => {
        resolveResponse = resolve;
      },
    );
  };
  try {
    const processPromise = pendingHarness.process(
      pendingJob,
      async () => ownedContext,
      request,
    );
    await entered;
    expect(pendingHarness.providerTasks.size).toBe(1);
    vi.advanceTimersByTime(100);
    await processPromise;
    expect(pendingHarness.providerTasks.size).toBe(1);
    expect(
      pendingHarness.steps.find(
        (step: r<WorkStep>) => step.kind === "settle_classification",
      ),
    ).toMatchObject({
      usage: { kind: "unknown" },
    });
    resolveResponse?.(
      new Response(
        JSON.stringify({
          object: "response",
          status: "completed",
          model: "gpt-6-luna",
          output: [
            {
              type: "message",
              role: "assistant",
              status: "completed",
              content: [
                {
                  type: "output_text",
                  text: JSON.stringify({ replyable: true }),
                },
              ],
            },
          ],
          usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
        }),
      ),
    );
    await Promise.all([...pendingHarness.providerTasks]);
    expect(pendingHarness.providerTasks.size).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("stale current state still settles known suggestion usage but blocks finalization", async () => {
  const h = harness({
    sealedKind: "reused_complete",
    classification: "classified",
  });
  let resolveResponse: ((response: r<Response>) => void) | undefined;
  let enteredProvider: (() => void) | undefined;
  const entered = new Promise<void>((resolve: r<() => void>) => {
    enteredProvider = resolve;
  });
  const request: OpenAIRequest = async () => {
    enteredProvider?.();
    return await new Promise<Response>(
      (resolve: wr<(response: r<Response>) => void>) => {
        resolveResponse = resolve;
      },
    );
  };
  const processPromise = h.process(job, async () => ownedContext, request);
  await entered;
  h.setCurrent(false);
  resolveResponse?.(
    new Response(
      JSON.stringify({
        object: "response",
        status: "completed",
        model: "gpt-6-luna",
        output: [
          {
            type: "message",
            role: "assistant",
            status: "completed",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({ text: "Sounds good!" }),
              },
            ],
          },
        ],
        usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
      }),
    ),
  );
  await processPromise;
  expect(
    h.steps.find((step: r<WorkStep>) => step.kind === "settle_suggestion"),
  ).toMatchObject({
    usage: { kind: "known", inputTokens: 10, outputTokens: 2, totalTokens: 12 },
  });
  expect(h.steps.some((step: r<WorkStep>) => step.kind === "finalize")).toBe(
    false,
  );
});
