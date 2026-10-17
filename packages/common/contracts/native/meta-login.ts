import { type } from "arktype";
import { MetaWebPage } from "../connector";
import { OpaqueId } from "../source";
import { NativeConnection } from "./read-model";

// The Instagram and Messenger sign-in on the generated bridge: the provider's
// own page in a window inside the app. One flat step shape carries every
// status; the values a status does not use are absent. No call or step ever
// carries a cookie or a password: the connector reads the window's cookies on
// this phone.

// The page's shape is the shared contract's (connector.ts); the bridge names it too.
export { MetaWebPage };

/**
 * The attempt's current step. `web_login_required` names the provider's page
 * (`web`) and the token to finish it under; `linked` the account; `failed` its
 * code. `starting` and `cancelling` change on their own, and `onMetaLoginStep`
 * says when. A finish before the window holds the sign-in answers with the
 * same `web_login_required` step and the `not_signed_in` notice.
 */
export const MetaLoginStep = type({
  ...NativeConnection,
  attemptId: OpaqueId,
  status:
    "'starting' | 'web_login_required' | 'cancelling' | 'cancelled' | 'linked' | 'failed'",
  "stepToken?": OpaqueId,
  "web?": MetaWebPage,
  "notice?": "'not_signed_in'",
  "accountId?": OpaqueId,
  "code?":
    "'source_login_failed' | 'unsupported_auth_step' | 'checkpoint' | 'rate_limited' | 'source_timeout' | 'source_disconnected'",
});
export type MetaLoginStep = typeof MetaLoginStep.infer;

export const StartMetaLoginRequest = type({
  "+": "reject",
  ...NativeConnection,
});
export type StartMetaLoginRequest = typeof StartMetaLoginRequest.infer;

/** Names one sign-in attempt: to read its step or cancel it. */
export const MetaLoginAttemptRequest = type({
  "+": "reject",
  ...NativeConnection,
  attemptId: OpaqueId,
});
export type MetaLoginAttemptRequest = typeof MetaLoginAttemptRequest.infer;

/**
 * The person finished on the provider's page, for the step `stepToken` names.
 * The connector reads the window's cookies on this phone; they are not in the
 * request.
 */
export const SubmitMetaLoginStepRequest = type({
  "+": "reject",
  ...NativeConnection,
  attemptId: OpaqueId,
  stepToken: OpaqueId,
});
export type SubmitMetaLoginStepRequest =
  typeof SubmitMetaLoginStepRequest.infer;

/** A content-free hint that an attempt's step changed; listeners read it again. */
export const MetaLoginStepChange = type({
  ...NativeConnection,
  attemptId: OpaqueId,
});
export type MetaLoginStepChange = typeof MetaLoginStepChange.infer;
