import { type } from "arktype";
import { NativeConnection } from "./read-model";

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
 * devices streams (C53); `notEntitled` chats no paid group funds, asked
 * about again at once on `resumeSync` or after an hour's recheck.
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

export const ReadImportCoverageRequest = type({
  "+": "reject",
  ...NativeConnection,
});
export type ReadImportCoverageRequest = typeof ReadImportCoverageRequest.infer;

/**
 * Message counts of one connection's history imports (M10), from the sync
 * service's history runs, kept apart because an exhausted source is not proof
 * that the account's whole history was there. `discovered` and `fetched` are
 * what this phone found and fetched from the source; `processed` is what the
 * runs finished (windows committed, and messages another device had already
 * uploaded); `failed` is what gave up for good (a failed job, or a run that
 * ran out of attempts); `unavailable` is what the phone could no longer
 * supply (a message removed after planning). The rest is still to be
 * processed. The API's per-chat history status stays the authority for a
 * single run.
 */
export const ReadImportCoverageResponse = type({
  discovered: Count,
  fetched: Count,
  processed: Count,
  failed: Count,
  unavailable: Count,
});
export type ReadImportCoverageResponse =
  typeof ReadImportCoverageResponse.infer;
