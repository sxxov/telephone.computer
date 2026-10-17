import { type } from "arktype";
import { NATIVE_PAGE_MAX } from "../limits";
import { ChatKey } from "../primitives";
import { NativeConnection, NativeCursor } from "./read-model";

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

/**
 * The sync service's state (target §10): `running` while it uploads,
 * `stopped` when the app has not started it, and the states an API answer put
 * its lanes in: `signed_out` (the session ended), `upgrade_required` (the app
 * is older than the API accepts) and `device_unregistered` (the API does not
 * know this phone as a device yet). No answer stops the service: the lanes
 * wait while the setup checklist (native/setup.ts) runs the fact the answer
 * names, and take work again once it is done, `device_unregistered` ending
 * on its own when the service has registered the phone.
 */
const SyncState = type(
  "'running' | 'stopped' | 'signed_out' | 'device_unregistered' | 'upgrade_required'",
);

export const ReadSyncStatusRequest = type({
  "+": "reject",
  ...NativeConnection,
});
export type ReadSyncStatusRequest = typeof ReadSyncStatusRequest.infer;

/**
 * The app's hint, without polling, that something the service may act on
 * changed: a selection change on this phone settled, the change feed reported
 * that a group's chats or entitlement changed elsewhere (C120), or the app
 * came to the foreground, signed in, linked a chat app or found the network
 * back. The setup checklist runs again with the backoff of failing facts
 * lifted, the chats it parked as `notEntitled` are asked about again at once
 * (the API still decides, so a chat still unfunded parks again), and the open
 * Remember this requests are read. It answers the status after the hint.
 */
export const ResumeSyncRequest = type({
  "+": "reject",
  ...NativeConnection,
});
export type ResumeSyncRequest = typeof ResumeSyncRequest.infer;

/**
 * Content-free counts of one connection's uploads. `queued` items are still
 * to sync, `historyRuns` of them history imports; `failed` items gave up
 * after their bounded attempts; `synced` items finished. `locksHeld` chats
 * this phone streams now and `waitingForLock` chats another of the user's
 * devices streams (C53); `working` items are ready to sync now (the one in
 * progress included: the rest wait out a backoff, another device's lock or a
 * parking); `notEntitled` chats no paid group funds, asked about again at
 * once on `resumeSync` or after an hour's recheck; `quotaExhausted` chats
 * whose Space has no messages left this period (C134), asked about again on
 * `resumeSync` (a renewal, an upgrade) or at the period's end;
 * `historyPaused` chats whose history waits on a pause (BP-04: the Space's
 * history paused itself at the gift plus its share of the period's messages,
 * or this member paused their own), their live windows going on, asked about
 * again on `resumeSync` (a continue or a resume) or at the period's end.
 */
export const ReadSyncStatusResponse = type({
  state: SyncState,
  queued: Count,
  historyRuns: Count,
  failed: Count,
  synced: Count,
  locksHeld: Count,
  waitingForLock: Count,
  working: Count,
  notEntitled: Count,
  quotaExhausted: Count,
  historyPaused: Count,
  lastSyncedAt: type("string > 0").atMostLength(64).or("null"),
  lastError: type(/^[a-z_]{1,64}$/).or("null"),
});
export type ReadSyncStatusResponse = typeof ReadSyncStatusResponse.infer;

/**
 * A content-free hint that a connection's sync status changed, or that a job
 * it streams for the app (native/jobs.ts) ended; listeners read them again.
 */
export const SyncStatusChange = type({ ...NativeConnection });
export type SyncStatusChange = typeof SyncStatusChange.infer;

export const ReadImportCoverageRequest = type({
  "+": "reject",
  ...NativeConnection,
});
export type ReadImportCoverageRequest = typeof ReadImportCoverageRequest.infer;

/**
 * Message counts of the imports (M10), from the sync service's history runs
 * and live windows, kept apart because an exhausted source is not proof that
 * the account's whole history was there. A chat with few pending messages is
 * planned as one live window, not a history run, so both count: every message
 * the service plans counts once. `discovered` and `fetched` are what this
 * phone found and fetched from the source; `processed` is what the runs and
 * windows finished (windows committed, and messages another device had
 * already uploaded); `failed` is what gave up for good (a failed job, a run
 * that ran out of attempts, or a window that did); `unavailable` is what the
 * phone could no longer supply (a message removed after planning). The rest
 * is still to be processed. The API's per-chat history status stays the
 * authority for a single run.
 */
const CoverageCounts = {
  discovered: Count,
  fetched: Count,
  processed: Count,
  failed: Count,
  unavailable: Count,
} as const;

/** The counts over every chat of one connection. */
export const ReadImportCoverageResponse = type({ ...CoverageCounts });
export type ReadImportCoverageResponse =
  typeof ReadImportCoverageResponse.infer;

export const ReadChatCoverageRequest = type({
  "+": "reject",
  ...NativeConnection,
  "cursor?": NativeCursor,
  limit: type("number.integer").atLeast(1).atMost(NATIVE_PAGE_MAX),
});
export type ReadChatCoverageRequest = typeof ReadChatCoverageRequest.infer;

/** One chat's counts, kept under the chat key the device and the API share (target §3). */
export const ChatCoverage = type({ chatKey: ChatKey, ...CoverageCounts });
export type ChatCoverage = typeof ChatCoverage.infer;

/**
 * The counts of the chats that have a history import, in chat key order, one
 * page at a time (a Space reads only its own chats' share, FT-10). Over every
 * page they add up to what `readImportCoverage` returns. `nextCursor` is null
 * after the last page.
 */
export const ReadChatCoverageResponse = type({
  chats: ChatCoverage.array().atMostLength(NATIVE_PAGE_MAX),
  nextCursor: NativeCursor.or("null"),
});
export type ReadChatCoverageResponse = typeof ReadChatCoverageResponse.infer;
