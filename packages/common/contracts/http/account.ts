import { type } from "arktype";
import { AuthProvider, IdToken, Nonce } from "./auth";
import { Unauthenticated } from "./errors";

/**
 * `DELETE /v2/me`: the signed-in user deletes their account, confirming with
 * a fresh identity token of the provider they signed in with (P3-16, C126).
 * The token must be the same subject's, issued within five minutes, with a
 * single-use nonce.
 */
export const DeleteAccount = type({
  "+": "reject",
  provider: AuthProvider,
  idToken: IdToken,
  nonce: Nonce,
});
export type DeleteAccount = typeof DeleteAccount.infer;

/**
 * `deleted` ends every device and session, deletes the groups the user owns
 * for their members and removes their memberships and assignments; the
 * user's memories and other data are erased right after. `existing` means
 * the account was already deleted. `confirmation_refused` changes nothing: the
 * token is not the signed-in user's, is stale, has a nonce already used or
 * fails its checks. After too many refused confirmations, attempts answer
 * `too_many_attempts` (429) until `retryAfterSeconds` have passed, whatever
 * token they carry.
 */
export const DeleteAccountResult = type({ "+": "reject", kind: "'deleted'" })
  // One branch per kind, so `parseResponse` reads a kind a newer server adds as `unsupported` (AP-11).
  .or({ "+": "reject", kind: "'existing'" })
  .or({ "+": "reject", kind: "'confirmation_refused'" })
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
