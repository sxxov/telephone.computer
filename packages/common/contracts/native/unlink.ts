import { type } from "arktype";
import { OpaqueId } from "../source";
import { NativeConnection } from "./read-model";

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

// Unlinking an account (M10). One connector database holds at most one source
// account per network, so unlinking the account is erasing its connector: the
// runtime logs the account out at the source through bridgev2, stops its sync
// service (which gives back its upload locks), and removes the connector's
// database content, kept avatars and attachment cache. The connection handle
// ends with the call; the app closes the connector and opens a fresh one.

/** Unlinks one linked source account of the open connection. */
export const UnlinkAccountRequest = type({
  "+": "reject",
  ...NativeConnection,
  accountId: OpaqueId,
});
export type UnlinkAccountRequest = typeof UnlinkAccountRequest.infer;

/**
 * Erases everything the connection holds: every linked account (logged out at
 * the source) and the local database. The account's deletion runs it for each
 * network (P3-15).
 */
export const EraseLocalDataRequest = type({
  "+": "reject",
  ...NativeConnection,
});
export type EraseLocalDataRequest = typeof EraseLocalDataRequest.infer;

/** How many accounts were logged out and removed. */
export const UnlinkResponse = type({ unlinkedAccounts: Count });
export type UnlinkResponse = typeof UnlinkResponse.infer;
