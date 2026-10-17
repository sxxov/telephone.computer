import { type } from "arktype";
import { NATIVE_PAGE_MAX } from "../limits";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { ChatTarget, Emoji } from "./chat-features";
import { NativeConnection, PartId } from "./read-model";

// What the person does to one message from its long-press menu (M14): react,
// and read the reactions it has. Each action goes to the source under the
// account policy and the send gate, as a send does, and answers `done`,
// `unavailable` or `refused` (`ActionResponse`).

const Count = type("number.integer >= 1").atMost(Number.MAX_SAFE_INTEGER);

/**
 * Reacts to a message with one emoji, replacing the account's earlier reaction
 * to it, or takes the account's reaction back (`emoji` null). A reaction the
 * chat does not take (`readChatFeatures`' `reactions`), an emoji outside the
 * ones it allows, a message that is not on this phone or was removed, and
 * taking back a reaction the account never made are refused.
 */
export const ReactToMessageRequest = type({
  "+": "reject",
  ...ChatTarget,
  messageId: OpaqueId,
  "partId?": PartId,
  emoji: Emoji.or("null"),
});
export type ReactToMessageRequest = typeof ReactToMessageRequest.infer;

/**
 * The reactions of up to one page of a chat's messages. A message without
 * reaction is left out of the answer.
 */
export const ReadReactionsRequest = type({
  "+": "reject",
  ...NativeConnection,
  chatKey: ChatKey,
  messageIds: OpaqueId.array().atLeastLength(1).atMostLength(NATIVE_PAGE_MAX),
});
export type ReadReactionsRequest = typeof ReadReactionsRequest.infer;

/** How many people reacted with one emoji, and whether the account is one. */
export const ReactionCount = type({
  emoji: Emoji,
  count: Count,
  mine: "boolean",
});
export type ReactionCount = typeof ReactionCount.infer;

/** One message's reactions, the most used emoji first. */
export const MessageReactions = type({
  messageId: OpaqueId,
  reactions: ReactionCount.array().atLeastLength(1).atMostLength(64),
});
export type MessageReactions = typeof MessageReactions.infer;

export const ReadReactionsResponse = type({
  messages: MessageReactions.array().atMostLength(NATIVE_PAGE_MAX),
});
export type ReadReactionsResponse = typeof ReadReactionsResponse.infer;
