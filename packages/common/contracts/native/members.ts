import { type } from "arktype";
import { NATIVE_PAGE_MAX } from "../limits";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { NativeConnection } from "./read-model";

// The people of a group chat (M14), from the bridge's room members.

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

/**
 * One page of a group's joined members, admins first and the same order on
 * every read; `after` is how many an earlier page returned. A direct chat, or
 * a chat the phone does not know, has none. Names come from `getProfiles`
 * (C122), so a page is ids and roles only.
 */
export const ReadMembersRequest = type({
  "+": "reject",
  ...NativeConnection,
  chatKey: ChatKey,
  "after?": Count,
  limit: type("number.integer").atLeast(1).atMost(NATIVE_PAGE_MAX),
});
export type ReadMembersRequest = typeof ReadMembersRequest.infer;

/** `userId` is the source user, or for `self` the linked account's id. */
export const GroupMember = type({
  userId: OpaqueId,
  self: "boolean",
  admin: "boolean",
});
export type GroupMember = typeof GroupMember.infer;

/** `total` counts every joined member; `next` is the `after` of the next page, null at the end. */
export const ReadMembersResponse = type({
  total: Count,
  members: GroupMember.array().atMostLength(NATIVE_PAGE_MAX),
  next: Count.or("null"),
});
export type ReadMembersResponse = typeof ReadMembersResponse.infer;
