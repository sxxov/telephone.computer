import { type } from "arktype";

import { OpaqueId, SourceMessageRef } from "./source.js";

export const MAX_SUGGESTION_TEXT_LENGTH = 8_000;

export const GroupSuggestionTarget = type({
  "+": "reject",
  groupId: OpaqueId,
  source: SourceMessageRef,
});

export type GroupSuggestionTarget = typeof GroupSuggestionTarget.infer;

export const SuggestionState = type({
  "+": "reject",
  kind: "'ready'",
  target: GroupSuggestionTarget,
  suggestionId: OpaqueId,
  text: type("string > 0").atMostLength(MAX_SUGGESTION_TEXT_LENGTH),
})
  .or({
    "+": "reject",
    kind: "'pending'",
    target: GroupSuggestionTarget,
    requestId: OpaqueId,
  })
  .or({
    "+": "reject",
    kind: "'context_required'",
    target: GroupSuggestionTarget,
    requestId: OpaqueId,
  })
  .or({
    "+": "reject",
    kind: "'unavailable'",
    target: GroupSuggestionTarget,
    retryable: "boolean",
  });

export type SuggestionState = typeof SuggestionState.infer;

export const ReplyabilityClassification = type({
  "+": "reject",
  sourceRefId: OpaqueId,
  classificationRevision: OpaqueId,
  replyable: "boolean",
});

export type ReplyabilityClassification =
  typeof ReplyabilityClassification.infer;
