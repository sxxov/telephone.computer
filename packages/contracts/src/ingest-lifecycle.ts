import { type } from "arktype";
import { IngestResource } from "./control.js";
import { CanonicalUtcInstant } from "./memory.js";
import { OpaqueId, SafeNonnegativeRevision } from "./source.js";
import { HexSha256 } from "./upload.js";

export const IngestResourceTuple = type([
  OpaqueId,
  OpaqueId,
  OpaqueId,
  OpaqueId,
  SafeNonnegativeRevision.atLeast(1),
]);
export const IngestReservationIdentity = type({
  "+": "reject",
  reservationId: OpaqueId,
  tenantId: OpaqueId,
  resource: IngestResource,
  workerFence: SafeNonnegativeRevision.atLeast(1).or("null"),
});
export type IngestReservationIdentity = typeof IngestReservationIdentity.infer;
export const IngestTerminalReason = type(
  "'completed' | 'fatal' | 'expired' | 'crashed' | 'startup'",
);
export type IngestTerminalReason = typeof IngestTerminalReason.infer;
export const IngestLifecycleOperation = type({
  "+": "reject",
  replacementId: OpaqueId,
  old: IngestReservationIdentity,
  lifecycleAuthorityId: OpaqueId,
  candidateOperationId: OpaqueId,
  nextResourceGeneration: SafeNonnegativeRevision.atLeast(1),
});
export type IngestLifecycleOperation = typeof IngestLifecycleOperation.infer;
export const IngestReplacementCandidate = type({
  "+": "reject",
  resource: IngestResource,
  workerOrigin: type("string")
    .atMostLength(512)
    .matching(/^https:\/\//u),
  wssPath: type("string").atMostLength(256).matching(/^\//u),
  credentialDigest: HexSha256,
  creationReceiptId: OpaqueId,
});
export type IngestReplacementCandidate =
  typeof IngestReplacementCandidate.infer;

const ResultIdentity = type({
  "+": "reject",
  replacementId: OpaqueId,
  candidateOperationId: OpaqueId,
  oldResource: IngestResource,
});
export const OldResourceInspection = ResultIdentity.merge({
  "+": "reject",
  kind: "'present' | 'unknown'",
}).or(
  ResultIdentity.merge({
    "+": "reject",
    kind: "'absent'",
    destructionReceiptId: OpaqueId,
    verificationDigest: HexSha256,
    verifiedAt: CanonicalUtcInstant,
  }),
);
export type OldResourceInspection = typeof OldResourceInspection.infer;
export const OldResourceDestruction = ResultIdentity.merge({
  "+": "reject",
  kind: "'acknowledged' | 'unknown'",
});
export type OldResourceDestruction = typeof OldResourceDestruction.infer;
export const CandidateInspection = ResultIdentity.merge({
  "+": "reject",
  kind: "'not_dispatched' | 'in_progress' | 'unknown'",
}).or(
  ResultIdentity.merge({
    "+": "reject",
    kind: "'candidate'",
    candidate: IngestReplacementCandidate,
  }),
);
export type CandidateInspection = typeof CandidateInspection.infer;
export const CandidateCreation = ResultIdentity.merge({
  "+": "reject",
  kind: "'unknown'",
}).or(
  ResultIdentity.merge({
    "+": "reject",
    kind: "'candidate'",
    candidate: IngestReplacementCandidate,
  }),
);
export type CandidateCreation = typeof CandidateCreation.infer;
export const CandidateVerification = ResultIdentity.merge({
  "+": "reject",
  kind: "'invalid' | 'unknown'",
}).or(
  ResultIdentity.merge({
    "+": "reject",
    kind: "'verified'",
    candidate: IngestReplacementCandidate,
    cleanReceiptId: OpaqueId,
    verificationDigest: HexSha256,
    verifiedAt: CanonicalUtcInstant,
  }),
);
export type CandidateVerification = typeof CandidateVerification.infer;

export const ReplacementRequestResult = type({
  kind: "'requested'",
  replacementId: OpaqueId,
  "+": "reject",
}).or({ kind: "'unavailable' | 'identity_mismatch'", "+": "reject" });
export type ReplacementRequestResult = typeof ReplacementRequestResult.infer;
export const ReplacementFenceResult = type({
  kind: "'fenced' | 'unavailable' | 'identity_mismatch'",
  "+": "reject",
});
export type ReplacementFenceResult = typeof ReplacementFenceResult.infer;
export const ReplacementRunResult = type({
  kind: "'complete' | 'unavailable' | 'stale_claim' | 'unknown' | 'invalid_evidence'",
  "+": "reject",
});
export type ReplacementRunResult = typeof ReplacementRunResult.infer;
export const ReplacementPageResult = type({
  kind: "'page'",
  afterId: type("string").atMostLength(256),
  count: type("number.integer >= 0").atMost(64),
  "+": "reject",
});
export type ReplacementPageResult = typeof ReplacementPageResult.infer;
