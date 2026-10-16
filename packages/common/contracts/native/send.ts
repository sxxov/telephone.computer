import { type } from "arktype";
import { NATIVE_FILE_NAME_MAX_LENGTH, NATIVE_SEND_PAGE_MAX } from "../limits";
import { OpaqueId } from "../source";
import {
  LocalSequence,
  NativeConnection,
  NativeText,
  PartId,
  ReplyReference,
} from "./read-model";

// A send names its chat by account and conversation, so a chat row can never
// route a send to another account or network (U01).
const SendChat = {
  ...NativeConnection,
  accountId: OpaqueId,
  conversationId: OpaqueId,
} as const;

/**
 * Dispatch evidence for one send, not recipient delivery. `queued` holds while
 * the runtime dispatches; the others are final for the command id.
 */
export const SendStatus = type(
  "'queued' | 'source_confirmed' | 'retryable_failure' | 'permanent_failure' | 'outcome_unknown'",
);
export type SendStatus = typeof SendStatus.infer;

/** One message part the source reports, as the timeline names it. */
export const MessageRef = type({ messageId: OpaqueId, partId: PartId });
export type MessageRef = typeof MessageRef.infer;

/**
 * The message a send replies to: an explicit connector reply link (C47). The
 * revision binds the reply to the version the user chose; the runtime refuses
 * the send if the message changed since.
 */
export const SendReply = type({
  "+": "reject",
  messageId: OpaqueId,
  "partId?": PartId,
  "revisionId?": OpaqueId,
});
export type SendReply = typeof SendReply.infer;

const FileName = type("string > 0").atMostLength(NATIVE_FILE_NAME_MAX_LENGTH);

/**
 * What a send carries besides its text: a file of one kind, or a place. A
 * place has no file name.
 */
export const SendAttachmentSummary = type({
  kind: "'image' | 'video' | 'audio' | 'file' | 'location'",
  name: FileName.or("null"),
});
export type SendAttachmentSummary = typeof SendAttachmentSummary.infer;

/**
 * One saved send command and its outcome. The command's text is shown only
 * until the source echoes the message; after that the timeline shows the
 * source's copy, and a removed echo shows no text at all. For an attachment
 * the text is its caption, empty when it has none.
 */
export const SendRecord = type({
  commandId: OpaqueId,
  sequence: LocalSequence,
  submittedAt: type("string > 0").atMostLength(64),
  dispatchStarted: "boolean",
  status: SendStatus,
  text: NativeText.or("null"),
  replyTo: ReplyReference.or("null"),
  "attachment?": SendAttachmentSummary,
  echo: MessageRef.or("null"),
  removed: "boolean",
});
export type SendRecord = typeof SendRecord.infer;

/**
 * Sends one text message under a command id the caller chose. Sending the
 * same id again never sends twice: the runtime returns the saved outcome.
 */
export const SendMessageRequest = type({
  "+": "reject",
  ...SendChat,
  commandId: OpaqueId,
  text: NativeText.atLeastLength(1),
  "replyTo?": SendReply,
});
export type SendMessageRequest = typeof SendMessageRequest.infer;

/**
 * `saved`: the runtime saved the command, and `record` is its outcome;
 * `unavailable`: the source is not connected or is busy, nothing was saved,
 * and the same command can be sent later;
 * `refused`: the chat or the reply target cannot be sent to, nothing was
 * saved, and sending the same command again would be refused again.
 */
export const SendMessageResponse = type({
  outcome: "'saved' | 'unavailable' | 'refused'",
  record: SendRecord.or("null"),
});
export type SendMessageResponse = typeof SendMessageResponse.infer;

/**
 * A file to send, read from a local file URI the app holds (a picker's copy).
 * `mime` is sniffed from the file when absent.
 */
export const SendFile = type({
  "+": "reject",
  kind: "'image' | 'video' | 'audio' | 'file'",
  uri: type("string")
    .matching(/^file:\/\/\//)
    .atMostLength(4096),
  name: FileName,
  "mime?": type(/^[a-z]{1,32}\/[a-z0-9][a-z0-9.+-]{0,95}$/),
});
export type SendFile = typeof SendFile.infer;

/** A place to send, in millionths of a degree (the bridge carries no fractions). */
export const SendLocation = type({
  "+": "reject",
  latitudeE6: type("number.integer").atLeast(-90_000_000).atMost(90_000_000),
  longitudeE6: type("number.integer").atLeast(-180_000_000).atMost(180_000_000),
});
export type SendLocation = typeof SendLocation.infer;

/**
 * Sends one file or one place under a command id the caller chose, as
 * `sendMessage` sends text: the same id never sends twice. Exactly one of
 * `file` and `location` is given. `caption` is the text that goes with it
 * (a file's caption, a place's comment) and may be empty. The answer is
 * `sendMessage`'s; `refused` also covers a kind, type or
 * size the chat's network does not take (its room features), a file that
 * cannot be read, and one larger than the send bound. Nothing is saved then.
 */
export const SendAttachmentRequest = type({
  "+": "reject",
  ...SendChat,
  commandId: OpaqueId,
  "caption?": NativeText,
  "file?": SendFile,
  "location?": SendLocation,
  "replyTo?": SendReply,
});
export type SendAttachmentRequest = typeof SendAttachmentRequest.infer;

export const ReadSendStatusRequest = type({
  "+": "reject",
  ...SendChat,
  commandId: OpaqueId,
});
export type ReadSendStatusRequest = typeof ReadSendStatusRequest.infer;

/** A command's saved outcome; null when the runtime never received it. */
export const ReadSendStatusResponse = type({
  commandId: OpaqueId,
  record: SendRecord.or("null"),
});
export type ReadSendStatusResponse = typeof ReadSendStatusResponse.infer;

export const ListSendsRequest = type({
  "+": "reject",
  ...SendChat,
  "beforeSeq?": LocalSequence,
  limit: type("number.integer").atLeast(1).atMost(NATIVE_SEND_PAGE_MAX),
});
export type ListSendsRequest = typeof ListSendsRequest.infer;

/** One chat's saved sends, newest first. */
export const ListSendsResponse = type({
  records: SendRecord.array().atMostLength(NATIVE_SEND_PAGE_MAX),
  nextBeforeSeq: LocalSequence.or("null"),
});
export type ListSendsResponse = typeof ListSendsResponse.infer;

/**
 * Reads whether a message can be the target of a reply. A message without a
 * part names its only part; a revision, when given, must still be current.
 */
export const ReadReplyTargetRequest = type({
  "+": "reject",
  ...SendChat,
  messageId: OpaqueId,
  "partId?": PartId,
  "revisionId?": OpaqueId,
});
export type ReadReplyTargetRequest = typeof ReadReplyTargetRequest.infer;

/**
 * `observed`: a message on this phone, with its current part and revision;
 * `accepted_local_send`: the user's own send the source accepted but has not
 * echoed yet; `unavailable`: nothing that can be shown or replied to.
 */
export const ReadReplyTargetResponse = type({
  kind: "'observed' | 'accepted_local_send' | 'unavailable'",
  canReply: "boolean",
  partId: PartId.or("null"),
  revisionId: OpaqueId.or("null"),
  commandId: OpaqueId.or("null"),
  text: NativeText.or("null"),
});
export type ReadReplyTargetResponse = typeof ReadReplyTargetResponse.infer;

/**
 * Reads what this chat's source takes from the app, so the composer offers
 * only what will send (M15). It reads the account's login and the room
 * features the source's connector reports for the chat, and never connects.
 */
export const ReadSendCapabilityRequest = type({
  "+": "reject",
  ...SendChat,
});
export type ReadSendCapabilityRequest = typeof ReadSendCapabilityRequest.infer;

/**
 * `canSend`: the chat takes messages from this app. False for a chat the app
 * never sends to (a WhatsApp community announcement group, a chat of an
 * account this phone does not hold) and for a chat whose connector reports no
 * room features. `canReply`: the chat takes a reply to one of its messages.
 * `attachmentKinds`: the kinds of attachment the chat takes, from its room
 * features (Messenger and Instagram take no location, Instagram no file). An
 * account the platform policy holds back (`readAccountStatus`) still has its
 * capability: the send waits.
 */
export const ReadSendCapabilityResponse = type({
  canSend: "boolean",
  canReply: "boolean",
  attachmentKinds: type("'image' | 'video' | 'audio' | 'file' | 'location'")
    .array()
    .atMostLength(5),
});
export type ReadSendCapabilityResponse =
  typeof ReadSendCapabilityResponse.infer;
