import { type } from "arktype";
import { OpaqueId } from "../source";
import { NativeConnection } from "./read-model";

// What a chat's source app lets the person do in that chat (M14), read from the
// connector's room features and the group's own state, and the actions that go
// to the source: a feature is offered only when the connector reports it.

/** A chat of one linked account, named as the bridge names it. */
export const ChatTarget = {
  ...NativeConnection,
  accountId: OpaqueId,
  conversationId: OpaqueId,
} as const;

const Milliseconds = type("number.integer")
  .atLeast(0)
  .atMost(Number.MAX_SAFE_INTEGER);

/** One emoji, or the short sequence of codepoints that draws one. */
export const Emoji = type("string > 0").atMostLength(32);

/**
 * The chat's disappearing-messages setting: how long messages stay, 0 for
 * off, and the timers the source offers.
 */
export const ChatDisappearing = type({
  timerMs: Milliseconds,
  options: Milliseconds.array().atMostLength(16),
});
export type ChatDisappearing = typeof ChatDisappearing.infer;

/**
 * A group's permissions: what the linked account is in it, and whether editing
 * the group's info and sending messages are for admins only.
 */
export const ChatPermissions = type({
  role: "'admin' | 'member'",
  editInfo: "'admins' | 'members'",
  send: "'admins' | 'members'",
});
export type ChatPermissions = typeof ChatPermissions.infer;

/** The reactions a chat takes: `allowed` lists the only emoji it takes, empty when it takes any. */
export const ChatReactions = type({ allowed: Emoji.array().atMostLength(32) });
export type ChatReactions = typeof ChatReactions.infer;

/**
 * Reads one chat's features. Every field is "not supported" (`null` or false)
 * for a chat or account the phone does not hold, so the screen shows nothing
 * for it rather than failing. It reads the account's login, the connector's
 * room features and the chat's saved state, and never connects.
 *
 * `description`, `permissions`, `invite` and `leave` are for groups only.
 * `invite` is true only when the account may make an invite link; `report`
 * is false everywhere (no connector can report a group). `encryption` is
 * `end_to_end` only where the source says so. `star` is WhatsApp's, offered
 * once the account holds a key to write app state with, and `messageInfo` is
 * the connector's read receipts. `deleteForMe` is false for every connector:
 * none reports it, so the app offers no way to delete a message for oneself.
 */
export const ReadChatFeaturesRequest = type({ "+": "reject", ...ChatTarget });
export type ReadChatFeaturesRequest = typeof ReadChatFeaturesRequest.infer;

export const ReadChatFeaturesResponse = type({
  description: type("string").atMostLength(2048).or("null"),
  disappearing: ChatDisappearing.or("null"),
  encryption: type("'end_to_end'").or("null"),
  permissions: ChatPermissions.or("null"),
  invite: "boolean",
  leave: "boolean",
  report: "boolean",
  reactions: ChatReactions.or("null"),
  deleteForMe: "boolean",
  star: "boolean",
  messageInfo: "boolean",
});
export type ReadChatFeaturesResponse = typeof ReadChatFeaturesResponse.infer;

/**
 * How one action on the source ended. `done`: the source took it.
 * `unavailable`: the source is not connected or the account is held back, and
 * nothing happened, so the same tap can be made again. `refused`: the chat,
 * message or account cannot take it, and asking again would be refused again.
 * A source error that is none of these fails the call.
 */
const ActionOutcome = type("'done' | 'unavailable' | 'refused'");

export const ActionResponse = type({ outcome: ActionOutcome });
export type ActionResponse = typeof ActionResponse.infer;

/** Asks the source for the group's invite link. Only an admin of a group the source can link gets one. */
export const ReadInviteLinkRequest = type({ "+": "reject", ...ChatTarget });
export type ReadInviteLinkRequest = typeof ReadInviteLinkRequest.infer;

export const ReadInviteLinkResponse = type({
  outcome: ActionOutcome,
  url: type("string")
    .matching(/^https:\/\//)
    .atMostLength(512)
    .or("null"),
});
export type ReadInviteLinkResponse = typeof ReadInviteLinkResponse.infer;

/** Leaves the group on the source. The messages already on the phone stay. */
export const LeaveChatRequest = type({ "+": "reject", ...ChatTarget });
export type LeaveChatRequest = typeof LeaveChatRequest.infer;
