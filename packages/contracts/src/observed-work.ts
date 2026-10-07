import { type } from "arktype";

import { LocalPaidChatTerminalLookup } from "./connector.js";
import {
  CalendarCandidate,
  CanonicalUtcInstant,
  MemoryExtractionCandidate,
} from "./memory.js";
import { CanonicalChatRef, canonicalChatKey } from "./source.js";
import { LocalContextTimeOrder, MAX_CONTEXT_CALLS } from "./context.js";
import { OpaqueId, SourceMessageRef } from "./source.js";
import { HexSha256 } from "./upload.js";

export const MAX_OBSERVED_READ_BYTES = 4096;
export const MAX_OBSERVED_GROUP_MATERIAL_BYTES = 64 * 1024;
export const MAX_OBSERVED_STEP_BYTES = 8192;
export const MAX_TERMINAL_RECOVERY_BATCHES = 10;
export const MAX_TERMINAL_RECOVERY_MS = 30_000;

const ReadCommonSuggestionShape = type({
  "+": "reject",
  groupId: OpaqueId,
  ownerConnectionId: OpaqueId,
  source: SourceMessageRef,
});
export const ReadCommonSuggestion = ReadCommonSuggestionShape.narrow(
  (input: r<typeof ReadCommonSuggestionShape.infer>) =>
    new TextEncoder().encode(JSON.stringify(input)).byteLength <=
    MAX_OBSERVED_READ_BYTES,
);
export type ReadCommonSuggestion = typeof ReadCommonSuggestion.infer;

export const LookupIngestTerminal = LocalPaidChatTerminalLookup;
export type LookupIngestTerminal = typeof LookupIngestTerminal.infer;

export const AcceptedPaidChatTerminal = type({
  "+": "reject",
  version: "1",
  kind: "'committed'",
  disposition: "'complete_for_job'",
  historyCoverage: "'local_partial'",
  lookupDigest: HexSha256,
  bindingDigest: HexSha256,
  observationCount: type("number.integer > 0").atMost(100),
  memberDigest: HexSha256,
  candidateId: HexSha256,
  candidateDigest: HexSha256,
  acceptanceId: HexSha256,
  acceptanceDigest: HexSha256,
  acceptedAt: CanonicalUtcInstant,
});
export type AcceptedPaidChatTerminal = typeof AcceptedPaidChatTerminal.infer;

export const LookupIngestTerminalResult = AcceptedPaidChatTerminal.or({
  "+": "reject",
  kind: "'pending' | 'unavailable' | 'conflict' | 'not_authorized'",
  batchId: OpaqueId,
  bodySha256: HexSha256,
});
export type LookupIngestTerminalResult =
  typeof LookupIngestTerminalResult.infer;

const ReadCommonSuggestionResultShape = type({
  "+": "reject",
  request: ReadCommonSuggestion,
  kind: "'ready'",
  suggestionId: OpaqueId,
  text: type("string > 0").atMostLength(MAX_OBSERVED_READ_BYTES),
}).or({
  "+": "reject",
  request: ReadCommonSuggestion,
  kind: "'missing' | 'unavailable' | 'not_authorized'",
});
export const ReadCommonSuggestionResult =
  ReadCommonSuggestionResultShape.narrow(
    (input: r<typeof ReadCommonSuggestionResultShape.infer>) =>
      new TextEncoder().encode(JSON.stringify(input)).byteLength <=
      MAX_OBSERVED_READ_BYTES,
  );
export type ReadCommonSuggestionResult =
  typeof ReadCommonSuggestionResult.infer;

const WorkMember = {
  reservationId: OpaqueId,
  grantId: OpaqueId,
  socketId: OpaqueId,
  claimId: OpaqueId,
  batchId: OpaqueId,
  memberIndex: type("number.integer >= 0").atMost(99),
  digestVersion: "1",
  semanticDigest: HexSha256,
} as const;
const Work = { ...WorkMember, workKey: HexSha256 } as const;
const Usage = type({
  "+": "reject",
  kind: "'known'",
  inputTokens: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
  outputTokens: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
  totalTokens: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
})
  .narrow(
    (
      usage: r<{
        inputTokens: number;
        outputTokens: number;
        totalTokens: number;
      }>,
    ) =>
      Number.isSafeInteger(usage.inputTokens + usage.outputTokens) &&
      usage.inputTokens + usage.outputTokens === usage.totalTokens,
  )
  .or({ "+": "reject", kind: "'unknown' | 'not_requested'" });
const Settlement = {
  ...Work,
  attemptId: HexSha256,
  inputDigest: HexSha256,
  resultKind: type("string").matching(/^[a-z_]{1,64}$/u),
  usage: Usage,
} as const;
export const ObservedContextProof = type({
  "+": "reject",
  grantId: OpaqueId,
  socketId: OpaqueId,
  callId: OpaqueId,
  ordinal: type("number.integer > 0").atMost(MAX_CONTEXT_CALLS),
  requestDigest: HexSha256,
  resultDigest: HexSha256,
});
export type ObservedContextProof = typeof ObservedContextProof.infer;
export const ObservedContextProofTuple = type([
  OpaqueId,
  OpaqueId,
  OpaqueId,
  type("number.integer > 0").atMost(MAX_CONTEXT_CALLS),
  HexSha256,
  HexSha256,
]);

const ObservedWorkStepShape = type({
  "+": "reject",
  ...WorkMember,
  kind: "'seal'",
  eligibleMemberIndices: type("number.integer >= 0")
    .atMost(99)
    .array()
    .atLeastLength(1)
    .atMostLength(100),
  context: ObservedContextProof,
})
  .or({
    "+": "reject",
    ...Work,
    kind: "'prior_heads'",
  })
  .or({
    "+": "reject",
    ...Work,
    kind: "'reserve_extraction'",
    inputDigest: HexSha256,
    deadlineAt: CanonicalUtcInstant,
  })
  .or({
    "+": "reject",
    ...Settlement,
    kind: "'settle_extraction' | 'settle_classification'",
  })
  .or({
    "+": "reject",
    ...Work,
    kind: "'commit_extraction'",
    attemptId: HexSha256,
    inputDigest: HexSha256,
    candidate: MemoryExtractionCandidate.or("null"),
  })
  .or({
    "+": "reject",
    ...Work,
    kind: "'reserve_classification'",
    classificationRevision: OpaqueId,
    inputDigest: HexSha256,
    deadlineAt: CanonicalUtcInstant,
  })
  .or({
    "+": "reject",
    ...Work,
    kind: "'commit_classification'",
    attemptId: HexSha256,
    inputDigest: HexSha256,
    classificationRevision: OpaqueId,
    replyable: "boolean",
  })
  .or({
    "+": "reject",
    ...Work,
    kind: "'group_material'",
    classificationReceiptId: HexSha256,
  })
  .or({
    "+": "reject",
    ...Work,
    kind: "'reserve_suggestion'",
    classificationReceiptId: HexSha256,
    materialDigest: HexSha256,
    inputDigest: HexSha256,
    deadlineAt: CanonicalUtcInstant,
  })
  .or({ "+": "reject", ...Settlement, kind: "'settle_suggestion'" })
  .or({
    "+": "reject",
    ...Work,
    kind: "'finalize'",
    classificationReceiptId: HexSha256,
    materialDigest: HexSha256,
    attemptId: HexSha256,
    inputDigest: HexSha256,
    text: type("string > 0").atMostLength(4000).or("null"),
  });
export const ObservedWorkStep = ObservedWorkStepShape.narrow(
  (input: r<typeof ObservedWorkStepShape.infer>) =>
    new TextEncoder().encode(JSON.stringify(input)).byteLength <=
    MAX_OBSERVED_STEP_BYTES,
);
export type ObservedWorkStep = typeof ObservedWorkStep.infer;

export const SealedObservedWork = type({
  "+": "reject",
  kind: "'new_sealed' | 'existing_pending' | 'reused_complete'",
  workKey: HexSha256,
  snapshotId: HexSha256,
  sourceRefId: OpaqueId,
  semanticDigest: HexSha256,
  parentGeneration: "number.integer >= 1",
  originalMessageAtExact: LocalContextTimeOrder,
  occurredAt: CanonicalUtcInstant,
  sourceStartAt: CanonicalUtcInstant,
  sourceEndAt: CanonicalUtcInstant,
  fundingClaimId: HexSha256,
});
export type SealedObservedWork = typeof SealedObservedWork.infer;
export const ObservedAttemptResult = type({
  "+": "reject",
  kind: "'reserved' | 'existing_pending'",
  attemptId: HexSha256,
  workKey: HexSha256,
  fundingClaimId: HexSha256,
  inputDigest: HexSha256,
})
  .or({
    "+": "reject",
    kind: "'reused_complete'",
    attemptId: HexSha256,
    receiptId: OpaqueId,
  })
  .or({ "+": "reject", kind: "'pending' | 'conflict'" });
export type ObservedAttemptResult = typeof ObservedAttemptResult.infer;
export const ObservedClassificationResult = type({
  "+": "reject",
  kind: "'classified'",
  receiptId: HexSha256,
  effectiveReplyable: "boolean",
}).or({ "+": "reject", kind: "'pending' | 'conflict'" });
export type ObservedClassificationResult =
  typeof ObservedClassificationResult.infer;
export const ObservedEffectResult = type({
  "+": "reject",
  kind: "'committed'",
  receiptId: OpaqueId,
}).or({ "+": "reject", kind: "'settled' | 'pending' | 'conflict'" });
export type ObservedEffectResult = typeof ObservedEffectResult.infer;

const PriorMemoryHead = type({
  "+": "reject",
  id: OpaqueId,
  connectionId: OpaqueId,
  chat: CanonicalChatRef,
  content: "string",
  recordedAt: CanonicalUtcInstant,
  sourceStartAt: CanonicalUtcInstant,
  sourceEndAt: CanonicalUtcInstant,
  extractionVersion: OpaqueId,
  sourceRefIds: OpaqueId.array().atLeastLength(1).atMostLength(100),
  calendarHeadIds: OpaqueId.array().atMostLength(100),
  superseded: "false",
  sourceInvalid: "false",
});
export const ObservedPriorHeads = type({
  "+": "reject",
  kind: "'prior_heads'",
  workKey: HexSha256,
  memories: PriorMemoryHead.array().atMostLength(100),
  calendarEntries: type({
    "+": "reject",
    id: OpaqueId,
    memoryId: OpaqueId,
    connectionId: OpaqueId,
    chat: CanonicalChatRef,
    value: CalendarCandidate,
  })
    .array()
    .atMostLength(100),
}).narrow(
  (input: r<{ memories: object[]; calendarEntries: object[] }>) =>
    new TextEncoder().encode(JSON.stringify(input)).byteLength <= 256 * 1024,
);
export type ObservedPriorHeads = typeof ObservedPriorHeads.infer;
const Revision = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
const GroupMemory = type({
  "+": "reject",
  id: OpaqueId,
  content: "string",
  recordedAt: CanonicalUtcInstant,
  sourceStartAt: CanonicalUtcInstant,
  sourceEndAt: CanonicalUtcInstant,
  extractionVersion: OpaqueId,
  sourceRefIds: OpaqueId.array().atLeastLength(1).atMostLength(8),
});
export const ObservedGroupMaterial = type({
  "+": "reject",
  kind: "'group_material'",
  workKey: HexSha256,
  classificationReceiptId: HexSha256,
  effectiveReplyable: "boolean",
  materialDigest: HexSha256,
  target: {
    "+": "reject",
    groupId: OpaqueId,
    targetKey: type("string > 0").atMostLength(2048),
    mappings: type({
      "+": "reject",
      ownerTenantId: OpaqueId,
      chatKey: type("string > 0").atMostLength(2048),
      sourceRefId: OpaqueId,
    })
      .array()
      .exactlyLength(1),
    sourceRevision: OpaqueId,
    contextRevision: OpaqueId,
    memoryRevision: OpaqueId,
    modelRevision: OpaqueId,
    promptRevision: OpaqueId,
    replyLanguage: type("string > 0").atMostLength(64),
  },
  window: {
    "+": "reject",
    kind: "'candidates'",
    scope: {
      "+": "reject",
      actorId: OpaqueId,
      groupId: OpaqueId,
      accessRevision: Revision,
    },
    candidates: type({
      "+": "reject",
      assignmentId: OpaqueId,
      assignmentEpoch: Revision,
      ownerTenantId: OpaqueId,
      chat: CanonicalChatRef,
      memory: GroupMemory,
    })
      .array()
      .atMostLength(8),
    coverage: {
      "+": "reject",
      knownChats: Revision,
      readyChats: Revision,
      visitedChats: Revision,
      readChats: Revision,
      unavailableChats: "0",
      unvisitedChats: "0",
      furtherMemoryPages: "0",
      overBudgetChats: "0",
    },
    next: "null",
  },
  heads: type({
    "+": "reject",
    chat: CanonicalChatRef,
    memories: type({
      "+": "reject",
      memoryId: OpaqueId,
      projectionDigest: HexSha256,
      headDigest: HexSha256,
    })
      .array()
      .atMostLength(8),
  })
    .array()
    .atLeastLength(1)
    .atMostLength(8),
}).narrow(
  (input: r<{ heads: { chat: CanonicalChatRef; memories: object[] }[] }>) =>
    input.heads.reduce(
      (count: number, head: r<(typeof input.heads)[number]>) =>
        count + head.memories.length,
      0,
    ) <= 8 &&
    new Set(
      input.heads.map((head: r<(typeof input.heads)[number]>) =>
        canonicalChatKey(head.chat),
      ),
    ).size === input.heads.length &&
    new TextEncoder().encode(JSON.stringify(input)).byteLength <=
      MAX_OBSERVED_GROUP_MATERIAL_BYTES,
);
export type ObservedGroupMaterial = typeof ObservedGroupMaterial.infer;
export const ObservedSuggestionAttempt = type({
  "+": "reject",
  kind: "'reserved' | 'existing_pending' | 'group_complete'",
  attemptId: HexSha256,
  inputDigest: HexSha256,
});
export type ObservedSuggestionAttempt = typeof ObservedSuggestionAttempt.infer;
export const ObservedMemberCommitted = type({
  "+": "reject",
  kind: "'member_committed'",
  batchId: OpaqueId,
  memberIndex: type("number.integer >= 0").atMost(99),
  workKey: HexSha256,
  snapshotId: HexSha256,
  terminalId: HexSha256,
});
export type ObservedMemberCommitted = typeof ObservedMemberCommitted.infer;
export type ObservedWorkStepResult =
  | SealedObservedWork
  | ObservedAttemptResult
  | ObservedClassificationResult
  | ObservedEffectResult
  | ObservedPriorHeads
  | ObservedGroupMaterial
  | ObservedSuggestionAttempt
  | ObservedMemberCommitted
  | AcceptedPaidChatTerminal;

const ContinuationMember = {
  reservationId: OpaqueId,
  grantId: OpaqueId,
  socketId: OpaqueId,
  continuationId: HexSha256,
  batchId: OpaqueId,
  memberIndex: "0",
  semanticDigest: HexSha256,
} as const;
const ContinuationWork = {
  ...ContinuationMember,
  workKey: HexSha256,
  leaseId: OpaqueId,
  leaseGeneration: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
  groupId: OpaqueId,
  targetChatId: OpaqueId,
  classificationReceiptId: HexSha256,
} as const;
const ObservedContinuationStepShape = type({
  "+": "reject",
  ...ContinuationMember,
  kind: "'continue_context_proof'",
  context: ObservedContextProof,
  foundRowDigest: HexSha256,
})
  .or({
    "+": "reject",
    ...ContinuationMember,
    kind: "'continue_known_work'",
  })
  .or({
    "+": "reject",
    ...ContinuationWork,
    kind: "'continue_group_material'",
  })
  .or({
    "+": "reject",
    ...ContinuationWork,
    kind: "'continue_reserve_suggestion'",
    materialDigest: HexSha256,
    inputDigest: HexSha256,
    deadlineAt: CanonicalUtcInstant,
  })
  .or({
    "+": "reject",
    ...ContinuationWork,
    kind: "'continue_settle_suggestion'",
    materialDigest: HexSha256,
    inputDigest: HexSha256,
    attemptId: HexSha256,
    resultKind: type("string").matching(/^[a-z_]{1,64}$/u),
    usage: Usage,
    text: type("string > 0").atMostLength(4000).or("null"),
  })
  .or({
    "+": "reject",
    ...ContinuationWork,
    kind: "'continue_finalize'",
    materialDigest: HexSha256,
    inputDigest: HexSha256,
    attemptId: HexSha256,
  });
export const ObservedContinuationStep = ObservedContinuationStepShape.narrow(
  (input: r<typeof ObservedContinuationStepShape.infer>) =>
    new TextEncoder().encode(JSON.stringify(input)).byteLength <=
    MAX_OBSERVED_STEP_BYTES,
);
export type ObservedContinuationStep = typeof ObservedContinuationStep.infer;

export const ContinuedContextVerified = type({
  "+": "reject",
  kind: "'context_verified'",
  continuationId: HexSha256,
  proofDigest: HexSha256,
});
export type ContinuedContextVerified = typeof ContinuedContextVerified.infer;
export const ContinuedKnownWork = type({
  "+": "reject",
  kind: "'known_work'",
  continuationId: HexSha256,
  sealed: SealedObservedWork,
  classification: ObservedClassificationResult.extract({
    kind: "'classified'",
  }),
});
export type ContinuedKnownWork = typeof ContinuedKnownWork.infer;
export const ContinuedSuggestionReceipt = type({
  "+": "reject",
  kind: "'group_receipt'",
  receiptId: HexSha256,
  attemptId: HexSha256,
  disposition: "'published' | 'no_suggestion'",
  resultDigest: HexSha256,
});
export type ContinuedSuggestionReceipt =
  typeof ContinuedSuggestionReceipt.infer;
export type ObservedContinuationStepResult =
  | ContinuedContextVerified
  | ContinuedKnownWork
  | ContinuedSuggestionReceipt
  | ObservedGroupMaterial
  | ObservedSuggestionAttempt
  | ObservedEffectResult
  | AcceptedPaidChatTerminal;
