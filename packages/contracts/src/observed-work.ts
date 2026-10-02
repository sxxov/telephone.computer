import { type } from "arktype";

import { LocalRecentSequence } from "./connector.js";
import { CanonicalUtcInstant } from "./memory.js";
import { LocalSourceInstanceId, OpaqueId, SourceMessageRef } from "./source.js";
import { HexSha256 } from "./upload.js";

export const MAX_OBSERVED_READ_BYTES = 4096;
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

const LookupIngestTerminalShape = type({
  "+": "reject",
  registrationId: OpaqueId,
  sourceLinkId: OpaqueId,
  ownerConnectionId: OpaqueId,
  localConnectionId: LocalSourceInstanceId,
  connectionGeneration: LocalSourceInstanceId,
  linkEpoch: LocalSourceInstanceId,
  batchId: OpaqueId,
  windowId: LocalRecentSequence,
  windowIdentityDigest: HexSha256,
  bodySha256: HexSha256,
});
export const LookupIngestTerminal = LookupIngestTerminalShape.narrow(
  (input: r<typeof LookupIngestTerminalShape.infer>) =>
    new TextEncoder().encode(JSON.stringify(input)).byteLength <=
    MAX_OBSERVED_READ_BYTES,
);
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
