import { type } from "arktype";

import {
  LocalRecentSequence,
  LocalPreparationCursor,
  MAX_LOCAL_TEXT_LENGTH,
} from "./connector.js";
import { IngestScope, IngestResource, ingestResourceKey } from "./control.js";
import { HexSha256, MAX_UPLOAD_BATCH_BYTES } from "./upload.js";
import {
  CanonicalChatRef,
  MAX_OPAQUE_ID_LENGTH,
  OpaqueId,
  SourceMessageRef,
  SourceNetwork,
  canonicalChatKey,
} from "./source.js";

export { MAX_UPLOAD_BATCH_BYTES } from "./upload.js";

const NonnegativeSafeInteger = type("number.integer >= 0").atMost(
  Number.MAX_SAFE_INTEGER,
);

export const UploadBinding = type({
  "+": "reject",
  batchId: OpaqueId,
  connectionId: OpaqueId,
  connectionGeneration: OpaqueId,
  chat: CanonicalChatRef,
  leaseId: OpaqueId,
  leaseGeneration: NonnegativeSafeInteger,
  workerFence: NonnegativeSafeInteger,
  declaredBytes: type("number.integer > 0").atMost(MAX_UPLOAD_BATCH_BYTES),
});

export type UploadBinding = typeof UploadBinding.infer;

export const NativeUtcInstant = type("string.date.iso")
  .matching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/)
  .narrow(
    (value: r<string>) =>
      new Date(value).toISOString().slice(0, 19) === value.slice(0, 19),
  );
const ObservationIdentity = type({
  sequence: LocalRecentSequence,
  eventId: OpaqueId,
  observedAt: NativeUtcInstant.or("null"),
});
const UploadObservation = ObservationIdentity.merge({
  "+": "reject",
  kind: "'message'",
  source: SourceMessageRef.omit("revisionId"),
  senderId: OpaqueId,
  sourceTimestamp: NativeUtcInstant,
  originalMessageAt: NativeUtcInstant.or("null"),
  text: type("string").atMostLength(MAX_LOCAL_TEXT_LENGTH),
  "replyTo?": SourceMessageRef,
  "mediaHandle?": OpaqueId,
})
  .narrow(
    (
      event: r<{
        source: { chat: { network: string } };
        sourceTimestamp: string;
        originalMessageAt: string | null;
      }>,
    ) =>
      event.originalMessageAt === null ||
      (event.source.chat.network === "whatsapp" &&
        event.originalMessageAt === event.sourceTimestamp),
  )
  .or(
    ObservationIdentity.merge({
      "+": "reject",
      kind: "'edit'",
      source: SourceMessageRef.merge({ "+": "reject", revisionId: OpaqueId }),
      "text?": type("string").atMostLength(MAX_LOCAL_TEXT_LENGTH),
    }),
  )
  .or(
    ObservationIdentity.merge({
      "+": "reject",
      kind: "'delete_part'",
      source: SourceMessageRef.omit("revisionId").merge({
        "+": "reject",
        partId: type("string").atMostLength(MAX_OPAQUE_ID_LENGTH),
      }),
    }),
  )
  .or(
    ObservationIdentity.merge({
      "+": "reject",
      kind: "'delete_message'",
      source: SourceMessageRef.omit("partId", "revisionId"),
    }),
  );

export const UploadObservationBody = type({
  "+": "reject",
  version: "2",
  connectionId: OpaqueId,
  connectionGeneration: OpaqueId,
  chat: CanonicalChatRef,
  after: LocalRecentSequence.or("'0'"),
  through: LocalRecentSequence,
  observations: UploadObservation.array().atLeastLength(1).atMostLength(100),
});

export type UploadObservationBody = typeof UploadObservationBody.infer;

// The caller validates the upload body first; source admission and hashing stay server-side.
export function isOrdinaryOriginal(
  member: r<UploadObservationBody["observations"][number]>,
): member is Extract<
  UploadObservationBody["observations"][number],
  { kind: "message" }
> {
  return (
    member.kind === "message" &&
    member.source.chat.network === "whatsapp" &&
    member.source.chat.realmId === undefined &&
    member.source.partId !== undefined &&
    !("revisionId" in member.source) &&
    member.originalMessageAt !== null &&
    member.observedAt !== null &&
    member.originalMessageAt === member.sourceTimestamp &&
    member.mediaHandle === undefined
  );
}

export const IngestReceipt = type({
  "+": "reject",
  kind: "'received'",
  batchId: OpaqueId,
  workerFence: NonnegativeSafeInteger,
  reservationUntil: "string.date.iso",
})
  .or({
    "+": "reject",
    kind: "'committed'",
    batchId: OpaqueId,
    receiptId: OpaqueId,
  })
  .or({
    "+": "reject",
    kind: "'reupload_required'",
    batchId: OpaqueId,
  })
  .or({
    "+": "reject",
    kind: "'failed'",
    batchId: OpaqueId,
    retryable: "boolean",
  });

export type IngestReceipt = typeof IngestReceipt.infer;

export const IngestSocketGrant = type({
  "+": "reject",
  scope: IngestScope,
  resource: IngestResource,
  reservationId: OpaqueId,
  reservationUntil: "string.date.iso",
  workerFence: NonnegativeSafeInteger,
  grantId: OpaqueId,
  socketId: OpaqueId,
  socketUntil: "string.date.iso",
});
export type IngestSocketGrant = typeof IngestSocketGrant.infer;

export const IngestActivation = type({
  "+": "reject",
  kind: "'activation'",
  resource: IngestResource,
  reservationId: OpaqueId,
  tenantId: OpaqueId,
  workerFence: NonnegativeSafeInteger.atLeast(1),
  reservationUntil: "string.date.iso",
  remainingMs: type("number.integer > 0").atMost(120_000),
});
export type IngestActivation = typeof IngestActivation.infer;
export const IngestActivationReceipt = IngestActivation.omit(
  "kind",
  "remainingMs",
).merge({
  "+": "reject",
  kind: "'activated'",
  receiptId: OpaqueId,
});
export type IngestActivationReceipt = typeof IngestActivationReceipt.infer;

const PositivePreparationCursor = LocalPreparationCursor.exclude("'0'");

export const StageDeclaration = type({
  "+": "reject",
  version: "1",
  kind: "'declare'",
  operationId: OpaqueId,
  batchId: OpaqueId,
  leaseId: OpaqueId,
  leaseGeneration: NonnegativeSafeInteger,
  scopeId: PositivePreparationCursor,
  windowId: PositivePreparationCursor,
  windowAfter: LocalPreparationCursor,
  windowThrough: PositivePreparationCursor,
  windowIdentityDigest: HexSha256,
  subsetAfter: LocalPreparationCursor,
  subsetThrough: PositivePreparationCursor,
  encoderVersion: "1",
  bodySha256: HexSha256,
  bodyBytes: type("number.integer > 0").atMost(MAX_UPLOAD_BATCH_BYTES),
  observationCount: type("number.integer > 0").atMost(100),
});
export type StageDeclaration = typeof StageDeclaration.infer;

export const MAX_ADMITTED_CONTINUATION_BYTES = 4096;
const ClaimAdmittedContinuationShape = type({
  "+": "reject",
  version: "1",
  operationId: OpaqueId,
  batchId: OpaqueId,
  windowId: PositivePreparationCursor,
  windowIdentityDigest: HexSha256,
  bodySha256: HexSha256,
  reservationId: OpaqueId,
});
export const ClaimAdmittedContinuation = ClaimAdmittedContinuationShape.narrow(
  (input: r<typeof ClaimAdmittedContinuationShape.infer>) =>
    new TextEncoder().encode(JSON.stringify(input)).byteLength <=
    MAX_ADMITTED_CONTINUATION_BYTES,
);
export type ClaimAdmittedContinuation = typeof ClaimAdmittedContinuation.infer;

const SavedDeclarationMetadata = {
  batchId: OpaqueId,
  scopeId: PositivePreparationCursor,
  windowId: PositivePreparationCursor,
  windowAfter: LocalPreparationCursor,
  windowThrough: PositivePreparationCursor,
  windowIdentityDigest: HexSha256,
  subsetAfter: LocalPreparationCursor,
  subsetThrough: PositivePreparationCursor,
  encoderVersion: "1",
  bodySha256: HexSha256,
  bodyBytes: type("number.integer > 0").atMost(MAX_UPLOAD_BATCH_BYTES),
  observationCount: type("number.integer > 0").atMost(100),
} as const;
const ClaimAdmittedContinuationResultShape = type({
  "+": "reject",
  kind: "'claimed'",
  ...SavedDeclarationMetadata,
  continuationId: HexSha256,
  reservationId: OpaqueId,
  workerFence: NonnegativeSafeInteger.atLeast(1),
  reservationUntil: "string.date.iso",
  resource: IngestResource,
}).or({
  "+": "reject",
  kind: "'pending_original' | 'already_terminal' | 'source_changed' | 'access_changed' | 'reservation_unavailable' | 'operation_conflict'",
});
export const ClaimAdmittedContinuationResult =
  ClaimAdmittedContinuationResultShape.narrow(
    (input: r<typeof ClaimAdmittedContinuationResultShape.infer>) =>
      new TextEncoder().encode(JSON.stringify(input)).byteLength <=
      MAX_ADMITTED_CONTINUATION_BYTES,
  );
export type ClaimAdmittedContinuationResult =
  typeof ClaimAdmittedContinuationResult.infer;

export const ContinueAdmittedBatch = type({
  "+": "reject",
  version: "1",
  kind: "'continue_admitted_batch'",
  operationId: OpaqueId,
  continuationId: HexSha256,
  batchId: OpaqueId,
  bodySha256: HexSha256,
  leaseId: OpaqueId,
  leaseGeneration: NonnegativeSafeInteger,
});
export type ContinueAdmittedBatch = typeof ContinueAdmittedBatch.infer;

const AdmittedContinuationAuthorityShape = type({
  "+": "reject",
  kind: "'continuation_ready'",
  ...SavedDeclarationMetadata,
  continuationId: HexSha256,
  lookupDigest: HexSha256,
  bindingDigest: HexSha256,
  memberDigest: HexSha256,
  executionDigest: HexSha256,
});
export const AdmittedContinuationAuthority =
  AdmittedContinuationAuthorityShape.narrow(
    (input: r<typeof AdmittedContinuationAuthorityShape.infer>) =>
      new TextEncoder().encode(JSON.stringify(input)).byteLength <=
      MAX_ADMITTED_CONTINUATION_BYTES,
  );
export type AdmittedContinuationAuthority =
  typeof AdmittedContinuationAuthority.infer;

export const ReadyForSavedBody = AdmittedContinuationAuthorityShape.omit("kind")
  .merge({
    kind: "'ready_for_saved_body'",
  })
  .narrow(
    (input: r<object>) =>
      new TextEncoder().encode(JSON.stringify(input)).byteLength <=
      MAX_ADMITTED_CONTINUATION_BYTES,
  );
export type ReadyForSavedBody = typeof ReadyForSavedBody.infer;

const AdmitSavedUploadContinuationShape = type({
  "+": "reject",
  kind: "'bind_saved_upload'",
  grantId: OpaqueId,
  socketId: OpaqueId,
  frame: ContinueAdmittedBatch,
  leaseRemainingMs: type("number.integer > 0").atMost(30_000),
}).or({
  "+": "reject",
  kind: "'verify_saved_body'",
  grantId: OpaqueId,
  socketId: OpaqueId,
  continuationId: HexSha256,
  batchId: OpaqueId,
  bodySha256: HexSha256,
  bodyBytes: type("number.integer > 0").atMost(MAX_UPLOAD_BATCH_BYTES),
  observationCount: type("number.integer > 0").atMost(100),
  memberDigest: HexSha256,
  leaseId: OpaqueId,
  leaseGeneration: NonnegativeSafeInteger,
});
export const AdmitSavedUploadContinuation =
  AdmitSavedUploadContinuationShape.narrow(
    (input: r<typeof AdmitSavedUploadContinuationShape.infer>) =>
      new TextEncoder().encode(JSON.stringify(input)).byteLength <=
      MAX_ADMITTED_CONTINUATION_BYTES,
  );
export type AdmitSavedUploadContinuation =
  typeof AdmitSavedUploadContinuation.infer;
export const AdmitSavedUploadContinuationResult =
  AdmittedContinuationAuthority.or({
    "+": "reject",
    kind: "'saved_body_received'",
    continuationId: HexSha256,
    batchId: OpaqueId,
    bodySha256: HexSha256,
    workerFence: NonnegativeSafeInteger.atLeast(1),
  })
    .or({
      "+": "reject",
      kind: "'pending_original' | 'already_terminal' | 'source_changed' | 'access_changed' | 'reservation_unavailable' | 'operation_conflict' | 'lease_expired' | 'invalid_payload' | 'batch_conflict'",
    })
    .narrow(
      (input: r<object>) =>
        new TextEncoder().encode(JSON.stringify(input)).byteLength <=
        MAX_ADMITTED_CONTINUATION_BYTES,
    );
export type AdmitSavedUploadContinuationResult =
  typeof AdmitSavedUploadContinuationResult.infer;

export const MAX_RECEIVED_METADATA_BYTES = MAX_UPLOAD_BATCH_BYTES + 262_144;
export const CanonicalReceivedGrant = IngestSocketGrant.narrow(
  (grant: r<IngestSocketGrant>) =>
    [grant.reservationUntil, grant.socketUntil].every(
      (value: r<string>) =>
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
        new Date(value).toISOString() === value,
    ),
);
export const ReceivedMember = ObservationIdentity.merge({
  "+": "reject",
  kind: "'message'",
  source: SourceMessageRef.omit("revisionId"),
  sourceTimestamp: NativeUtcInstant,
  originalMessageAt: NativeUtcInstant.or("null"),
})
  .narrow(
    (
      event: r<{
        source: { chat: { network: string } };
        sourceTimestamp: string;
        originalMessageAt: string | null;
      }>,
    ) =>
      event.originalMessageAt === null ||
      (event.source.chat.network === "whatsapp" &&
        event.originalMessageAt === event.sourceTimestamp),
  )
  .or(
    ObservationIdentity.merge({
      "+": "reject",
      kind: "'edit'",
      source: SourceMessageRef.merge({ "+": "reject", revisionId: OpaqueId }),
    }),
  )
  .or(
    ObservationIdentity.merge({
      "+": "reject",
      kind: "'delete_part'",
      source: SourceMessageRef.omit("revisionId").merge({
        "+": "reject",
        partId: type("string").atMostLength(MAX_OPAQUE_ID_LENGTH),
      }),
    }),
  )
  .or(
    ObservationIdentity.merge({
      "+": "reject",
      kind: "'delete_message'",
      source: SourceMessageRef.omit("partId", "revisionId"),
    }),
  );
export type ReceivedMember = typeof ReceivedMember.infer;
export const PersistedReceivedSource = type([
  SourceNetwork,
  OpaqueId,
  OpaqueId.or("null"),
  OpaqueId,
  OpaqueId,
  type(["0"]).or(
    type(["1", type("string").atMostLength(MAX_OPAQUE_ID_LENGTH)]),
  ),
  type(["0"]).or(type(["1", OpaqueId])),
]);

export const RecordReceivedManifest = type({
  "+": "reject",
  claimId: OpaqueId,
  grant: CanonicalReceivedGrant,
  declaration: StageDeclaration,
  members: ReceivedMember.array().atLeastLength(1).atMostLength(100),
});
export type RecordReceivedManifest = typeof RecordReceivedManifest.infer;
export const RecordedReceivedManifest = type({
  "+": "reject",
  kind: "'recorded' | 'duplicate'",
  batchId: OpaqueId,
  claimId: OpaqueId,
  bodySha256: HexSha256,
  workerFence: NonnegativeSafeInteger.atLeast(1),
});
export type RecordedReceivedManifest = typeof RecordedReceivedManifest.infer;

export const MAX_SOURCE_ORIGINAL_REQUEST_BYTES = 8192;
export const MAX_SOURCE_ORIGINAL_RESULT_BYTES = 4096;
export const AdmitFirstOriginal = type({
  "+": "reject",
  reservationId: OpaqueId,
  grantId: OpaqueId,
  socketId: OpaqueId,
  claimId: OpaqueId,
  batchId: OpaqueId,
  memberIndex: type("number.integer >= 0").atMost(99),
  digestVersion: "1",
  semanticDigest: HexSha256,
});
export type AdmitFirstOriginal = typeof AdmitFirstOriginal.infer;
const OriginalMemberEcho = type({
  batchId: OpaqueId,
  memberIndex: type("number.integer >= 0").atMost(99),
  stageClaimId: OpaqueId,
  operationId: HexSha256,
  workerFence: NonnegativeSafeInteger.atLeast(1),
  digestVersion: "1",
  semanticDigest: HexSha256,
});
export const OriginalMemberResult = OriginalMemberEcho.merge({
  "+": "reject",
  kind: "'historical_admitted' | 'historical_replay'",
  sourceClaimId: HexSha256,
  sourceRefId: HexSha256,
  barrier: "'settled'",
})
  .or(
    OriginalMemberEcho.merge({
      "+": "reject",
      kind: "'source_rejected'",
      reason: "'semantic_conflict' | 'final_source_cas'",
      barrier: "'rejected'",
    }),
  )
  .or(
    OriginalMemberEcho.merge({
      "+": "reject",
      kind: "'source_pending'",
      barrier: "'pending'",
    }),
  );
export type OriginalMemberResult = typeof OriginalMemberResult.infer;

export function receivedScopeKey(scope: r<IngestScope>): string {
  return JSON.stringify([
    scope.actorId,
    scope.sessionId,
    scope.registrationId,
    scope.sourceLinkId,
    scope.ownerConnectionId,
    scope.connectionId,
    scope.connectionGeneration,
    scope.linkEpoch,
    scope.groupId,
    canonicalChatKey(scope.chat),
    scope.accessRevision,
    scope.ruleRevision,
    scope.assignmentId,
    scope.assignmentEpoch,
  ]);
}
export function receivedGrantKey(grant: r<IngestSocketGrant>): string {
  return JSON.stringify([
    receivedScopeKey(grant.scope),
    ingestResourceKey(grant.resource),
    grant.reservationId,
    grant.reservationUntil,
    grant.workerFence,
    grant.grantId,
    grant.socketId,
    grant.socketUntil,
  ]);
}
export function receivedDeclarationKey(
  declaration: r<StageDeclaration>,
): string {
  return JSON.stringify([
    declaration.version,
    declaration.kind,
    declaration.operationId,
    declaration.batchId,
    declaration.leaseId,
    declaration.leaseGeneration,
    declaration.scopeId,
    declaration.windowId,
    declaration.windowAfter,
    declaration.windowThrough,
    declaration.windowIdentityDigest,
    declaration.subsetAfter,
    declaration.subsetThrough,
    declaration.encoderVersion,
    declaration.bodySha256,
    declaration.bodyBytes,
    declaration.observationCount,
  ]);
}

export const IngestLease = type({
  "+": "reject",
  leaseId: OpaqueId,
  generation: NonnegativeSafeInteger,
  remainingMs: type("number.integer > 0").atMost(30_000),
});
export type IngestLease = typeof IngestLease.infer;

export const StageAdmission = type({
  "+": "reject",
  claimId: OpaqueId,
  grant: IngestSocketGrant,
  declaration: StageDeclaration,
  remainingMs: type("number.integer > 0").atMost(5000),
});
export type StageAdmission = typeof StageAdmission.infer;

export const CheckIngestActivation = type({
  "+": "reject",
  reservationId: OpaqueId,
  workerFence: NonnegativeSafeInteger.atLeast(1),
});
export const RedeemIngestTicket = type({ "+": "reject", ticket: HexSha256 });
export const CheckIngestSocket = type({
  "+": "reject",
  grantId: OpaqueId,
  socketId: OpaqueId,
});
export const AdmitIngestStage = CheckIngestSocket.merge({
  "+": "reject",
  declaration: StageDeclaration,
  leaseRemainingMs: type("number.integer > 0").atMost(30_000),
});

export const IngestClientFrame = type({
  "+": "reject",
  kind: "'lease'",
  operationId: OpaqueId,
})
  .or(StageDeclaration)
  .or(ContinueAdmittedBatch)
  .or({
    "+": "reject",
    kind: "'release'",
    leaseId: OpaqueId,
    leaseGeneration: NonnegativeSafeInteger,
  });
export type IngestClientFrame = typeof IngestClientFrame.infer;

export const IngestDenial = type({
  "+": "reject",
  kind: "'not_authorized' | 'access_changed' | 'reservation_unavailable' | 'attempts_exhausted' | 'chat_upload_locked' | 'lease_expired' | 'operation_conflict' | 'invalid_payload' | 'batch_conflict' | 'capacity_exhausted' | 'reupload_required'",
});
export type IngestDenial = typeof IngestDenial.infer;

export const IngestServerFrame = type({
  "+": "reject",
  kind: "'connected'",
  grant: IngestSocketGrant,
})
  .or({ "+": "reject", kind: "'lease'", lease: IngestLease })
  .or({
    "+": "reject",
    kind: "'ready_for_body'",
    admission: StageAdmission,
  })
  .or(ReadyForSavedBody)
  .or(IngestReceipt.extract({ kind: "'received'" }))
  .or({
    "+": "reject",
    kind: "'terminal_ready'",
    batchId: OpaqueId,
    bodySha256: HexSha256,
  })
  .or(IngestDenial);
export type IngestServerFrame = typeof IngestServerFrame.infer;
