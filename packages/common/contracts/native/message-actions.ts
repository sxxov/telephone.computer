import { type } from "arktype";
import { NATIVE_PAGE_MAX } from "../limits";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { ChatTarget, Emoji } from "./chat-features";
import {
  LocalSequence,
  NativeConnection,
  PartId,
  TimelineEvent,
} from "./read-model";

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

// Message info and stars (M14).

/**
 * Who has read and who was delivered one message of the account's own, from
 * the receipts the sources reported. A message that is not the account's has
 * none (`mine` false); a message the chat lacks is `unavailable`. Each list is
 * the earliest first, at most one page, with the number of people in all.
 */
export const ReadMessageInfoRequest = type({
  "+": "reject",
  ...NativeConnection,
  chatKey: ChatKey,
  messageId: OpaqueId,
});
export type ReadMessageInfoRequest = typeof ReadMessageInfoRequest.infer;

/** One person's receipt and when it arrived (a delivery's time is when the phone heard of it). */
export const MessageReceipt = type({
  userId: OpaqueId,
  at: type("string > 0").atMostLength(64),
});
export type MessageReceipt = typeof MessageReceipt.infer;

/** One kind of receipt: the first page of people and how many there are in all. */
export const MessageReceipts = type({
  total: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
  people: MessageReceipt.array().atMostLength(NATIVE_PAGE_MAX),
});

export const ReadMessageInfoResponse = type({
  kind: "'found' | 'unavailable'",
  mine: "boolean",
  sentAt: type("string > 0").atMostLength(64).or("null"),
  read: MessageReceipts,
  delivered: MessageReceipts,
});
export type ReadMessageInfoResponse = typeof ReadMessageInfoResponse.infer;

/**
 * Stars or unstars a message on the source. Only a chat that reports
 * `star` (`readChatFeatures`) takes it; a message the phone lacks is refused.
 */
export const StarMessageRequest = type({
  "+": "reject",
  ...ChatTarget,
  messageId: OpaqueId,
  "partId?": PartId,
  starred: "boolean",
});
export type StarMessageRequest = typeof StarMessageRequest.infer;

/**
 * Which of the named messages of a chat are starred (at most one page of
 * ids), so the menu offers Star or Unstar.
 */
export const ReadStarsRequest = type({
  "+": "reject",
  ...NativeConnection,
  chatKey: ChatKey,
  messageIds: OpaqueId.array().atLeastLength(1).atMostLength(NATIVE_PAGE_MAX),
});
export type ReadStarsRequest = typeof ReadStarsRequest.infer;

export const ReadStarsResponse = type({
  starred: OpaqueId.array().atMostLength(NATIVE_PAGE_MAX),
});
export type ReadStarsResponse = typeof ReadStarsResponse.infer;

/**
 * A chat's starred messages, newest first, with how many there are. A message
 * is shown whole, as a timeline shows it; stars the source set before this
 * phone linked appear once the source syncs them.
 */
export const ReadStarredRequest = type({
  "+": "reject",
  ...NativeConnection,
  chatKey: ChatKey,
  "beforeSeq?": LocalSequence,
  limit: type("number.integer").atLeast(1).atMost(NATIVE_PAGE_MAX),
});
export type ReadStarredRequest = typeof ReadStarredRequest.infer;

export const ReadStarredResponse = type({
  count: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
  events: TimelineEvent.array().atMostLength(NATIVE_PAGE_MAX),
  nextBeforeSeq: LocalSequence.or("null"),
});
export type ReadStarredResponse = typeof ReadStarredResponse.infer;
