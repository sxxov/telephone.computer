import { type } from "arktype";
import {
  NATIVE_SEARCH_PAGE_MAX,
  NATIVE_SEARCH_QUERY_MAX_LENGTH,
} from "../limits";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { NativeConnection, NativeCursor, TimelineEvent } from "./read-model";

/**
 * Searches the text of the messages on this phone (C105): English and Malay
 * ignoring case and diacritics, Chinese by characters. Without a chat key it
 * searches every chat of the connection.
 */
export const SearchMessagesRequest = type({
  "+": "reject",
  ...NativeConnection,
  query: type("string > 0").atMostLength(NATIVE_SEARCH_QUERY_MAX_LENGTH),
  "chatKey?": ChatKey,
  "cursor?": NativeCursor,
});
export type SearchMessagesRequest = typeof SearchMessagesRequest.infer;

/** One message whose current text matches, as its chat's timeline shows it. */
export const SearchMatch = type({
  chatKey: ChatKey,
  accountId: OpaqueId,
  conversationId: OpaqueId,
  title: type("string").or("null"),
  event: TimelineEvent,
});
export type SearchMatch = typeof SearchMatch.infer;

/**
 * Matches in observation order, newest first, as timelines are ordered. A
 * page can be short, even empty, while `nextCursor` is set: each read is
 * bounded, and a long Chinese query is confirmed row by row. `indexing` says
 * messages stored before search existed are still being indexed, so older
 * matches may be missing.
 */
export const SearchMessagesResponse = type({
  matches: SearchMatch.array().atMostLength(NATIVE_SEARCH_PAGE_MAX),
  nextCursor: NativeCursor.or("null"),
  indexing: "boolean",
});
export type SearchMessagesResponse = typeof SearchMessagesResponse.infer;
