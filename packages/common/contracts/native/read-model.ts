import { type } from "arktype";
import {
  NATIVE_CHANGE_CHAT_KEYS_MAX,
  NATIVE_CURSOR_MAX_LENGTH,
  NATIVE_FILE_NAME_MAX_LENGTH,
  NATIVE_PAGE_MAX,
  NATIVE_PROFILE_REFS_MAX,
  NATIVE_UNREAD_COUNT_MAX,
} from "../limits";
import { ChatKey } from "../primitives";
import { MAX_OPAQUE_ID_LENGTH, OpaqueId, SourceNetwork } from "../source";

// The connector runtime bounds stored message text to WhatsApp's own longest message, 65,536 characters (C150): at most
// 131,072 UTF-16 units.
const NATIVE_TEXT_MAX_LENGTH = 131_072;

/** Message text as the connector runtime stores it. */
export const NativeText = type("string").atMostLength(NATIVE_TEXT_MAX_LENGTH);

/** A device-local observation sequence, as a decimal string. */
export const LocalSequence = type("string").matching(/^[1-9][0-9]{0,18}$/);

/** An opaque native page cursor. */
export const NativeCursor = type("string > 0").atMostLength(
  NATIVE_CURSOR_MAX_LENGTH,
);

const PageLimit = type("number.integer").atLeast(1).atMost(NATIVE_PAGE_MAX);
export const PartId = type("string").atMostLength(MAX_OPAQUE_ID_LENGTH);

// Every request names the open connection it reads; a stale handle is refused.
export const NativeConnection = {
  network: SourceNetwork,
  connectionId: OpaqueId,
  generation: OpaqueId,
} as const;

/**
 * What a message's attachment is, as the source described it, so the app
 * shows a photo or names the rest without reading it (M3d).
 */
const MediaKind = type("string").matching(
  /^(image|sticker|video|audio|voice|file)$/,
);

/**
 * What the source told of the user's own message (C150): `sent` it went,
 * `delivered` it reached the person, `read` the person read it (in a group,
 * everyone has), as WhatsApp's ticks say.
 */
const MessageStatus = type("'sent' | 'delivered' | 'read'");

export const ReplyReference = type({
  messageId: OpaqueId,
  partId: PartId.or("null"),
});
export type ReplyReference = typeof ReplyReference.infer;

/** One message in a timeline, with its latest edit applied. */
export const TimelineEvent = type({
  sequence: LocalSequence,
  messageId: OpaqueId,
  partId: PartId,
  senderId: OpaqueId,
  /**
   * The user sent the message, from this phone or another of their devices:
   * the bridge says so, since the source names the user in more than one way
   * and `senderId` may not equal the account's id (C150).
   */
  fromMe: "boolean",
  /** The receipts of the user's own message; null for another person's and for a removed one. */
  status: MessageStatus.or("null"),
  sentAt: type("string > 0").atMostLength(64),
  text: NativeText,
  edited: "boolean",
  removed: "boolean",
  replyTo: ReplyReference.or("null"),
  /** The attachment's media handle (native/media.ts), or null. */
  media: type("string").or("null"),
  /** The attachment's kind; null when there is none. */
  mediaKind: MediaKind.or("null"),
  /** The attachment's file name as the source gave it; null when there is none. */
  mediaName: type("string")
    .atMostLength(NATIVE_FILE_NAME_MAX_LENGTH)
    .or("null"),
  /** The attachment's size in bytes as the source declared it; null when unknown. */
  mediaSize: type("number.integer").atLeast(0).or("null"),
  /** The attachment's playing time in milliseconds; null for a file with none. */
  mediaDurationMs: type("number.integer").atLeast(0).or("null"),
});
export type TimelineEvent = typeof TimelineEvent.infer;

export const ChatSummary = type({
  chatKey: ChatKey,
  network: SourceNetwork,
  accountId: OpaqueId,
  conversationId: OpaqueId,
  /** The whole title; for a direct chat, the other person's label (C122). */
  title: type("string").or("null"),
  /** The title's secondary part, "~push name", which the app shows lighter. */
  titleNote: type("string").or("null"),
  avatar: type("string").or("null"),
  unreadCount: type("number.integer")
    .atLeast(0)
    .atMost(NATIVE_UNREAD_COUNT_MAX),
  lastEvent: TimelineEvent.or("null"),
  /**
   * What the chat is: `direct` for a chat with one other person, `group` for
   * every other. The bridge types a direct chat "dm" and leaves a group's
   * type empty or "space", so `group` is anything the bridge does not call
   * direct (M13).
   */
  kind: type("'direct' | 'group'"),
  /**
   * The label of whoever sent the newest message, the way the app names
   * people (C122) less its lighter "~push name" part; null for a direct
   * chat, for the user's own message and for a chat without messages. The
   * list leads a group's preview with it.
   */
  lastSender: type("string > 0").or("null"),
  /**
   * How many people are in a group, the user included; null for a direct
   * chat and until the bridge has listed the group's members.
   */
  memberCount: type("number.integer").atLeast(1).or("null"),
  /** The source muted the chat, and the mute has not ended. */
  muted: "boolean",
});
export type ChatSummary = typeof ChatSummary.infer;

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

/**
 * How many of this connection's chats the source has muted, across its
 * accounts (M13). Settings shows it; a chat's own state is `muted` on its
 * summary.
 */
export const CountMutedChatsRequest = type({
  "+": "reject",
  ...NativeConnection,
});
export type CountMutedChatsRequest = typeof CountMutedChatsRequest.infer;

export const CountMutedChatsResponse = type({ muted: Count });
export type CountMutedChatsResponse = typeof CountMutedChatsResponse.infer;

/**
 * Looks up messages of one chat by their source message ids (M13), as the
 * Sources sheet needs the messages a memory cites. At most one page of ids;
 * the answer has the newest part of each message that is on this phone, with
 * its latest edit applied and `removed` set when the source removed it. An id
 * with no message in the chat, or a chat key this phone does not know, is
 * simply absent: the message is not on this phone.
 */
export const ReadMessagesRequest = type({
  "+": "reject",
  ...NativeConnection,
  chatKey: ChatKey,
  messageIds: OpaqueId.array().atLeastLength(1).atMostLength(NATIVE_PAGE_MAX),
});
export type ReadMessagesRequest = typeof ReadMessagesRequest.infer;

export const ReadMessagesResponse = type({
  events: TimelineEvent.array().atMostLength(NATIVE_PAGE_MAX),
});
export type ReadMessagesResponse = typeof ReadMessagesResponse.infer;

/**
 * A source user as the device knows them, with WhatsApp's names kept apart
 * (C122): `name` is the name the user saved for the contact (elsewhere, the
 * network's name for them); `businessName` and `pushName`, the name the
 * person set, come from WhatsApp; `phone` is their number written readably,
 * null when the source hides it.
 */
export const Profile = type({
  userId: OpaqueId,
  name: type("string").or("null"),
  businessName: type("string").or("null"),
  pushName: type("string").or("null"),
  phone: type("string").or("null"),
  avatar: type("string").or("null"),
});
export type Profile = typeof Profile.infer;

export const ListChatsRequest = type({
  "+": "reject",
  ...NativeConnection,
  "cursor?": NativeCursor,
  limit: PageLimit,
});
export type ListChatsRequest = typeof ListChatsRequest.infer;

/** Chats ordered by their latest message time, newest first. */
export const ListChatsResponse = type({
  chats: ChatSummary.array().atMostLength(NATIVE_PAGE_MAX),
  nextCursor: NativeCursor.or("null"),
});
export type ListChatsResponse = typeof ListChatsResponse.infer;

export const ReadTimelineRequest = type({
  "+": "reject",
  ...NativeConnection,
  chatKey: ChatKey,
  /** The `nextBefore` of the previous page; absent reads from the newest message. */
  "before?": NativeCursor,
  limit: PageLimit,
});
export type ReadTimelineRequest = typeof ReadTimelineRequest.infer;

/** One chat's messages in the order they were sent (by time, then observation sequence), newest first. */
export const ReadTimelineResponse = type({
  chatKey: ChatKey,
  events: TimelineEvent.array().atMostLength(NATIVE_PAGE_MAX),
  /** What reads the page after this one (`before`); null when there is none. */
  nextBefore: NativeCursor.or("null"),
});
export type ReadTimelineResponse = typeof ReadTimelineResponse.infer;

/**
 * Marks a chat read on this phone (C150): its newest message becomes the
 * position the chats list counts unread messages from. The app asks when the
 * user has the chat open and a message from someone else is the newest.
 */
export const MarkChatReadRequest = type({
  "+": "reject",
  ...NativeConnection,
  chatKey: ChatKey,
});
export type MarkChatReadRequest = typeof MarkChatReadRequest.infer;

export const GetProfilesRequest = type({
  "+": "reject",
  ...NativeConnection,
  refs: OpaqueId.array().atLeastLength(1).atMostLength(NATIVE_PROFILE_REFS_MAX),
});
export type GetProfilesRequest = typeof GetProfilesRequest.infer;

/** Profiles for the known refs; unknown refs are omitted. */
export const GetProfilesResponse = type({
  profiles: Profile.array().atMostLength(NATIVE_PROFILE_REFS_MAX),
});
export type GetProfilesResponse = typeof GetProfilesResponse.infer;

/**
 * A content-free hint that local data changed, coalesced per chat. The
 * database stays authoritative: a listener refetches the named chats.
 */
export const LocalChange = type({
  ...NativeConnection,
  chatKeys: ChatKey.array().atMostLength(NATIVE_CHANGE_CHAT_KEYS_MAX),
  maxSequence: LocalSequence.or("null"),
});
export type LocalChange = typeof LocalChange.infer;
