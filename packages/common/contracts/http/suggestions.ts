import { type } from "arktype";
import {
  MAX_SUGGESTION_OPTION_LENGTH,
  SUGGESTION_OPTIONS,
  SUGGESTION_SOURCES_SHOWN,
} from "../limits";
import { CanonicalUtcInstant } from "../memory";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { HexSha256 } from "../upload";
import { JobId } from "./stream";

// `GET /v2/groups/{groupId}/suggestions/{targetKey}` (target §4.2): a group's
// common suggestion options for one target (C42, C104), read from the control
// DB only; a miss or stale entry asks for a `suggest` job instead.

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
// A device's local observation sequence, as the native read model gives it.
const Sequence = type(/^[1-9][0-9]{0,15}$/).pipe((text) => Number(text));

export const SuggestionParams = type({
  "+": "reject",
  groupId: OpaqueId,
  targetKey: HexSha256,
});

/**
 * `chatKey` is the caller's chat where the target shows: it only matches the
 * display location to the target's canonical chat (C45), and names the chat
 * a regeneration streams from. For a target with no replyable flag, `sentAt`
 * (the message's time) and `sequence` (its local sequence in that chat) tell
 * a processed message from one still waiting in a window.
 */
export const SuggestionQuery = type({
  "+": "reject",
  chatKey: ChatKey,
  "sentAt?": CanonicalUtcInstant,
  "sequence?": Sequence,
});
export type SuggestionQuery = typeof SuggestionQuery.infer;

/** One memory a suggestion was generated from: its owner, as a memory result names them, and its id. */
const SuggestionSource = type({
  "+": "reject",
  ownerId: OpaqueId,
  memoryId: OpaqueId,
});

/**
 * The memories the options were generated from (M14): how many the model read
 * as context, and the first few, which a person can open as Sources. The
 * model does not say which of them an option drew on, so every option of one
 * suggestion carries the same set: "this reply came from memories like these",
 * not "from these two".
 */
const SuggestionSources = type({
  "+": "reject",
  total: Count,
  memories: SuggestionSource.array().atMostLength(SUGGESTION_SOURCES_SHOWN),
});

/**
 * `ready`: the options in order, when they were generated and the coverage of
 * the search they came from. `pending`: a `suggest` job (named; the caller's
 * device streams it when it asked for it) is regenerating a missing or stale
 * entry. `not_replyable`: the message was processed and needs no reply.
 * `not_processed`: the message's window has not been processed yet.
 * `unknown_chat`: the caller has not registered the chat it reads from, so
 * it cannot stream a regeneration; registering it (`PUT /v2/chats`) fixes it.
 * `capacity_exhausted` comes with `Retry-After`.
 */
export const ReadSuggestionResult = type({
  "+": "reject",
  kind: "'ready'",
  options: type({
    "+": "reject",
    text: type("string > 0").atMostLength(MAX_SUGGESTION_OPTION_LENGTH),
    sources: SuggestionSources,
  })
    .array()
    .atLeastLength(1)
    .atMostLength(SUGGESTION_OPTIONS),
  generatedAt: CanonicalUtcInstant,
  coverage: {
    "+": "reject",
    owners: Count,
    ownersSearched: Count,
    timedOut: Count,
    truncated: "boolean",
  },
})
  .or({ "+": "reject", kind: "'pending'", jobId: JobId })
  // One branch per kind, so `parseResponse` reads a kind a newer server adds as `unsupported` (AP-11).
  .or({ "+": "reject", kind: "'not_replyable'" })
  .or({ "+": "reject", kind: "'not_processed'" })
  .or({ "+": "reject", kind: "'not_authorized'" })
  .or({ "+": "reject", kind: "'unknown_chat'" })
  .or({ "+": "reject", kind: "'device_registration_required'" })
  .or({ "+": "reject", kind: "'capacity_exhausted'" });
export type ReadSuggestionResult = typeof ReadSuggestionResult.infer;
