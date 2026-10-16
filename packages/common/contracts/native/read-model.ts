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

// The connector runtime bounds stored message text to 32,000 UTF-8 bytes.
const NATIVE_TEXT_MAX_LENGTH = 32_000;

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
});
export type ChatSummary = typeof ChatSummary.infer;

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
  "beforeSeq?": LocalSequence,
  limit: PageLimit,
});
export type ReadTimelineRequest = typeof ReadTimelineRequest.infer;

/** One chat's messages in observation order, newest first. */
export const ReadTimelineResponse = type({
  chatKey: ChatKey,
  events: TimelineEvent.array().atMostLength(NATIVE_PAGE_MAX),
  nextBeforeSeq: LocalSequence.or("null"),
});
export type ReadTimelineResponse = typeof ReadTimelineResponse.infer;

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
