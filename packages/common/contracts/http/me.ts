import { type } from "arktype";
import { AUTH_NAME_MAX_LENGTH, AUTH_PROVIDERS_MAX } from "../limits";
import { OpaqueId } from "../source";
import { AuthProvider } from "./auth";

/** A person's display name: one line, never blank. */
const DisplayName = type("string")
  .atMostLength(AUTH_NAME_MAX_LENGTH)
  .matching(/\S/);

/**
 * `GET /v2/me`: who is signed in. `name` is the display name the person gave
 * on About You or the identity provider's, null when there is none (M13). `providers` are the sign-in providers
 * linked to the account, in alphabetical order; an API that does not say leaves it out, and the app then offers
 * the providers its own build supports.
 */
export const Me = type({
  "+": "reject",
  userId: OpaqueId,
  email: "string.email",
  emailVerified: "boolean",
  name: DisplayName.or("null"),
  "providers?": AuthProvider.array().atMostLength(AUTH_PROVIDERS_MAX),
});
export type Me = typeof Me.infer;

/**
 * `PATCH /v2/me`: sets the display name that other members of a Space see.
 * Leading and trailing space is removed; a blank name is refused.
 */
export const UpdateMe = type({ "+": "reject", name: DisplayName });
export type UpdateMe = typeof UpdateMe.infer;

export const InvalidMeRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidMeRequest = typeof InvalidMeRequest.infer;

/** The updated account (200), or why the request was refused (400). */
export const UpdateMeResult = Me.or(InvalidMeRequest);
export type UpdateMeResult = typeof UpdateMeResult.infer;
