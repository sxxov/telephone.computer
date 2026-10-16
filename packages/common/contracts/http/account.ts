import { type } from "arktype";
import { AUTH_PASSWORD_MAX_LENGTH } from "../limits";
import { Unauthenticated } from "./errors";

/**
 * `DELETE /v2/me`: the signed-in user deletes their account, confirming with
 * their password in the same request (P3-15).
 */
export const DeleteAccount = type({
  "+": "reject",
  password: type("string > 0").atMostLength(AUTH_PASSWORD_MAX_LENGTH),
});
export type DeleteAccount = typeof DeleteAccount.infer;

/**
 * `deleted` ends every device and session, deletes the groups the user owns
 * for their members and removes their memberships and assignments; the
 * user's memories and other data are erased right after. `existing` means
 * the account was already deleted. `password_incorrect` changes nothing.
 * After too many wrong passwords, attempts answer `too_many_attempts` (429) until
 * `retryAfterSeconds` have passed, whatever password they carry.
 */
export const DeleteAccountResult = type({ "+": "reject", kind: "'deleted'" })
  // One branch per kind, so `parseResponse` reads a kind a newer server adds as `unsupported` (AP-11).
  .or({ "+": "reject", kind: "'existing'" })
  .or({ "+": "reject", kind: "'password_incorrect'" })
  .or({
    "+": "reject",
    kind: "'too_many_attempts'",
    retryAfterSeconds: type("number.integer >= 1").atMost(
      Number.MAX_SAFE_INTEGER,
    ),
  })
  .or(Unauthenticated);
export type DeleteAccountResult = typeof DeleteAccountResult.infer;

export const InvalidAccountRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidAccountRequest = typeof InvalidAccountRequest.infer;
