import { type } from "arktype";
import { NATIVE_ACCOUNT_TEXT_MAX_LENGTH } from "../limits";
import { OpaqueId } from "../source";
import { NativeConnection } from "./read-model";

// Platform policy safeguards (C130, M12). The runtime holds an account's
// source back when the source asks it to slow down, restricts it, or has
// not been heard from for days. The app only reads the state; the runtime
// decides it, and tells listeners through the sync status hint
// (`onSyncStatusChange`).

/**
 * How the runtime treats one account's source:
 * - `ok`: sends and sync run as usual.
 * - `waiting`: the source rate-limited the account. Sends wait (they are not
 *   dropped) until `retryAt`; the runtime backs off with jitter and never
 *   retries in a loop.
 * - `restricted`: the source banned the account for a while (WhatsApp's
 *   temporary ban) or asked for a checkpoint or challenge (Meta). Sends and
 *   source traffic for the account stop, and the account is never paired
 *   again automatically; the person acts in the official app.
 * - `needs_primary_phone`: the source has not sent anything for
 *   NATIVE_ACCOUNT_QUIET_DAYS days, so the person should open WhatsApp on the
 *   phone that owns the account before it unlinks this device.
 */
const AccountState = type(
  "'ok' | 'waiting' | 'restricted' | 'needs_primary_phone'",
);

/**
 * A short code for why the account is not `ok`, for the app to word and for
 * support to read: `rate_limited`, `temporary_ban_<code>` (WhatsApp's own ban
 * code), `meta_checkpoint`, `meta_challenge`, `meta_suspended` or
 * `quiet_source`. It carries no content.
 */
const ReasonCode = type(/^[a-z0-9_]{1,64}$/);

export const ReadAccountStatusRequest = type({
  "+": "reject",
  ...NativeConnection,
  accountId: OpaqueId,
});
export type ReadAccountStatusRequest = typeof ReadAccountStatusRequest.infer;

/**
 * One account's state. `reason` is null for `ok`. `retryAt` is when a
 * `waiting` account's sends try again, or when a ban the source dated ends; it
 * is null otherwise.
 */
export const ReadAccountStatusResponse = type({
  state: AccountState,
  reason: ReasonCode.or("null"),
  retryAt: type("string > 0").atMostLength(64).or("null"),
});
export type ReadAccountStatusResponse = typeof ReadAccountStatusResponse.infer;

/**
 * Who a linked account is, as Settings names it (M13): WhatsApp by its phone
 * number, Instagram by its handle (without the "@"), Messenger by its name.
 * Each field is null when the source has not told the device; `phone` is set
 * for WhatsApp only and `handle` for Instagram only.
 */
export const ReadAccountProfileRequest = type({
  "+": "reject",
  ...NativeConnection,
  accountId: OpaqueId,
});
export type ReadAccountProfileRequest = typeof ReadAccountProfileRequest.infer;

const ProfileText = type("string > 0").atMostLength(
  NATIVE_ACCOUNT_TEXT_MAX_LENGTH,
);

export const ReadAccountProfileResponse = type({
  phone: ProfileText.or("null"),
  handle: ProfileText.or("null"),
  name: ProfileText.or("null"),
});
export type ReadAccountProfileResponse =
  typeof ReadAccountProfileResponse.infer;
