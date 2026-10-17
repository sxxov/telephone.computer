import { type } from "arktype";
import { CHANGE_PAGE_DEFAULT, CHANGE_PAGE_MAX } from "../limits";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { Unauthenticated } from "./errors";

// A cursor is the feed position the server last returned, a decimal safe integer; clients pass it back unread.
const CHANGE_CURSOR = /^(0|[1-9]\d{0,15})$/;
const ChangeCursor = type("string").matching(CHANGE_CURSOR);
const ParsedChangeCursor = ChangeCursor.pipe((text, context) => {
  const position = Number(text);
  return Number.isSafeInteger(position)
    ? position
    : context.error("a change cursor");
});
const PageLimit = type("string.numeric.parse").narrow(
  (value) => Number.isInteger(value) && value >= 1 && value <= CHANGE_PAGE_MAX,
);

/**
 * What a change entry says changed (C120), keyed by kind and subject so a
 * burst coalesces to one entry:
 * - `group_chats`: a chat entered or left the group (an assignment, Select
 *   All, or a chat registered under Select All);
 * - `group_entitlement`: the group's entitlement or status changed;
 * - `group_usage`: the group's monthly message usage changed state: its quota or import gift ran out, or work
 *   became possible again (a reservation released, a new period, an upgrade), its history paused itself or was
 *   told to continue, or the reader paused or resumed their own history there (BP-04);
 * - `group_members`: a member joined, left, was removed or changed role,
 *   including the reader, or the group's icon changed (the entry says the
 *   group's own reads are stale, not which one);
 * - `device_revoked`: one of the reader's devices was revoked;
 * - `chat_memories`: a clear of one of the reader's own chats' memories
 *   finished (P3-23); the subject is that chat, which only its owner is told;
 * - `group_memories`: a clear finished of a chat a member of the group
 *   shares with it, so the memories the reader reads through the group
 *   changed; the subject is the group, never the member's chat.
 */
export const ChangeKind = type(
  "'group_chats' | 'group_entitlement' | 'group_usage' | 'group_members' | 'device_revoked' | 'chat_memories' | 'group_memories'",
);
export type ChangeKind = typeof ChangeKind.infer;

/**
 * `GET /v2/changes?after=&limit=`: the reader's change feed after `after`,
 * oldest first. A device without a cursor omits `after` and gets `reset`.
 */
export const ChangesPage = type({
  "+": "reject",
  "after?": ParsedChangeCursor,
  limit: PageLimit.default(String(CHANGE_PAGE_DEFAULT)),
});
export type ChangesPage = typeof ChangesPage.infer;

/**
 * One change entry: its kind and the id of the group, device or own chat it
 * names, never what changed. `kind` is a `ChangeKind`, or a kind a newer server
 * added; a device reads an entry of a kind it does not know as `reset`.
 */
const ChangeEntry = type({
  "+": "reject",
  kind: type("string").matching(/^[a-z][a-z0-9_]{0,63}$/),
  "groupId?": OpaqueId,
  "deviceId?": OpaqueId,
  "chatKey?": ChatKey,
});

/**
 * `changes`: up to `limit` entries and the cursor to send next as `after`;
 * `more` means further entries follow now. `reset`: the cursor is missing,
 * older than the feed keeps or not from this feed, so the device refreshes
 * everything once and reads on from `cursor`.
 */
export const ChangesResult = type({
  "+": "reject",
  kind: "'changes'",
  items: ChangeEntry.array().atMostLength(CHANGE_PAGE_MAX),
  cursor: ChangeCursor,
  more: "boolean",
})
  // One branch per kind, so `parseResponse` reads a kind a newer server adds as `unsupported` (AP-11).
  .or({ "+": "reject", kind: "'reset'", cursor: ChangeCursor })
  .or(Unauthenticated);
export type ChangesResult = typeof ChangesResult.infer;

export const InvalidChangesRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidChangesRequest = typeof InvalidChangesRequest.infer;
