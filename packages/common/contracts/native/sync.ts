import { type } from "arktype";
import { NativeConnection } from "./read-model";

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

/**
 * The sync service's state (target §10): `running` while it uploads,
 * `stopped` when the app has not started it, and the states it halts in
 * until it is started again: `signed_out` (the API session ended),
 * `device_unregistered` (the session has no registered device) and
 * `upgrade_required` (the app is older than the API accepts).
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
 * Content-free counts of one connection's uploads. `queued` items are still
 * to sync, `historyRuns` of them history imports; `failed` items gave up
 * after their bounded attempts; `synced` items finished. `locksHeld` chats
 * this phone streams now and `waitingForLock` chats another of the user's
 * devices streams (C53); `notEntitled` chats no paid group funds.
 */
export const ReadSyncStatusResponse = type({
  state: SyncState,
  queued: Count,
  historyRuns: Count,
  failed: Count,
  synced: Count,
  locksHeld: Count,
  waitingForLock: Count,
  notEntitled: Count,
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
