import { type } from "arktype";
import { PUSH_ENDPOINT_MAX_LENGTH } from "../limits";
import { NativeConnection } from "./read-model";

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

/**
 * The notification relay's web push endpoint for this device: an HTTPS URL
 * whose path is a secret, so it is never logged.
 */
const SourcePushEndpoint = type("string")
  .atMostLength(PUSH_ENDPOINT_MAX_LENGTH)
  .matching(/^https:\/\/[A-Za-z0-9.-]+(?::[0-9]{1,5})?\/[A-Za-z0-9._~\/-]*$/);

/**
 * Registers the endpoint with every linked account of the connection whose
 * source takes web push (WhatsApp, through whatsmeow's push config;
 * Instagram and Messenger, through mautrix-meta's), so the source pushes to
 * the relay when a message waits for this device (plan064 M0, C54). Accounts
 * whose source takes no web push count as `unsupported`, and accounts the
 * source logged out as `loggedOut` (M4b). An Instagram or Messenger account
 * that has not connected yet counts in none: its first connection registers
 * it (M9).
 */
export const RegisterSourcePushRequest = type({
  "+": "reject",
  ...NativeConnection,
  endpoint: SourcePushEndpoint,
});
export type RegisterSourcePushRequest = typeof RegisterSourcePushRequest.infer;

export const RegisterSourcePushResponse = type({
  registered: Count,
  unsupported: Count,
  loggedOut: Count,
});
export type RegisterSourcePushResponse =
  typeof RegisterSourcePushResponse.infer;
