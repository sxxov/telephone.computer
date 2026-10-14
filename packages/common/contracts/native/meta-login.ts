import { type } from "arktype";
import {
  MAX_META_LOGIN_FIELDS,
  MAX_META_LOGIN_INSTRUCTIONS_LENGTH,
  MAX_META_LOGIN_LABEL_LENGTH,
  MAX_META_LOGIN_OPTIONS,
  MAX_META_LOGIN_VALUE_LENGTH,
} from "../connector";
import { OpaqueId } from "../source";
import { NativeConnection } from "./read-model";

// The Instagram and Messenger sign-in on the generated bridge. One flat step
// shape carries every status; the values a status does not use are absent,
// and its fields list is empty.

const Label = type("string > 0").atMostLength(MAX_META_LOGIN_LABEL_LENGTH);

export const MetaLoginOption = type({ id: OpaqueId, label: Label });
export type MetaLoginOption = typeof MetaLoginOption.infer;

/** One input of a step; only `select` fields have options. */
export const MetaLoginField = type({
  id: OpaqueId,
  type: "'identifier' | 'password' | 'verification_code' | 'select'",
  label: Label,
  options: MetaLoginOption.array().atMostLength(MAX_META_LOGIN_OPTIONS),
});
export type MetaLoginField = typeof MetaLoginField.infer;

/**
 * The attempt's current step. `input_required` names the fields to fill and
 * the token to submit them under; `linked` the account; `failed` its code.
 * `starting`, `waiting_for_approval` and `cancelling` change on their own,
 * and `onMetaLoginStep` says when.
 */
export const MetaLoginStep = type({
  ...NativeConnection,
  attemptId: OpaqueId,
  status:
    "'starting' | 'waiting_for_approval' | 'input_required' | 'cancelling' | 'cancelled' | 'linked' | 'failed'",
  "stepToken?": OpaqueId,
  "instructions?": type("string").atMostLength(
    MAX_META_LOGIN_INSTRUCTIONS_LENGTH,
  ),
  fields: MetaLoginField.array().atMostLength(MAX_META_LOGIN_FIELDS),
  "canGoBack?": "boolean",
  "accountId?": OpaqueId,
  "code?":
    "'source_login_failed' | 'unsupported_auth_step' | 'rate_limited' | 'source_timeout' | 'source_disconnected'",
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

/** The values typed for the step `stepToken` names, one per field. */
export const SubmitMetaLoginStepRequest = type({
  "+": "reject",
  ...NativeConnection,
  attemptId: OpaqueId,
  stepToken: OpaqueId,
  fields: type({
    "+": "reject",
    id: OpaqueId,
    value: type("string").atMostLength(MAX_META_LOGIN_VALUE_LENGTH),
  })
    .array()
    .atMostLength(MAX_META_LOGIN_FIELDS),
});
export type SubmitMetaLoginStepRequest =
  typeof SubmitMetaLoginStepRequest.infer;

/** A content-free hint that an attempt's step changed; listeners read it again. */
export const MetaLoginStepChange = type({
  ...NativeConnection,
  attemptId: OpaqueId,
});
export type MetaLoginStepChange = typeof MetaLoginStepChange.infer;
