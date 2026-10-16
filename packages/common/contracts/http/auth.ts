import { type } from "arktype";
import {
  AUTH_ID_TOKEN_MAX_LENGTH,
  AUTH_NONCE_MAX_LENGTH,
  AUTH_NONCE_MIN_LENGTH,
} from "../limits";
import { OpaqueId } from "../source";

// Better Auth's endpoints under /api/auth that the app calls (C126): sign in with a provider's native identity
// token, sign out and read the session. The API serves them from the library, not from these schemas, and
// answers every other /api/auth path 404.

/** The identity providers the API signs a user in with. */
export const AuthProvider = type("'apple' | 'google'");
export type AuthProvider = typeof AuthProvider.infer;

/** A provider's identity token: a signed JWT. */
export const IdToken = type("string > 0").atMostLength(
  AUTH_ID_TOKEN_MAX_LENGTH,
);

/** The nonce the app asked the provider to put in the token; the API accepts it once. */
export const Nonce = type("string")
  .atLeastLength(AUTH_NONCE_MIN_LENGTH)
  .atMostLength(AUTH_NONCE_MAX_LENGTH);

/** A provider's identity token and the nonce the app asked the provider to put in it. */
export const ProviderToken = type({
  "+": "reject",
  token: IdToken,
  nonce: Nonce,
});
export type ProviderToken = typeof ProviderToken.infer;

/**
 * POST /api/auth/sign-in/social: signs in with the identity token a native sign-in returned. The token is
 * checked against the provider's keys, its audience, expiry and age, and the nonce is single-use.
 */
export const SignInSocial = type({
  "+": "reject",
  provider: AuthProvider,
  idToken: ProviderToken,
});
export type SignInSocial = typeof SignInSocial.infer;

export const SignOut = type({ "+": "reject" });
export type SignOut = typeof SignOut.infer;

/**
 * Every /api/auth answer. Success (200) bodies are not read; a failure carries
 * the library's error `code`, for example INVALID_TOKEN.
 */
export const AuthResult = type({ "code?": "string" });
export type AuthResult = typeof AuthResult.infer;

/** GET /api/auth/get-session: the signed-in session, or null. */
export const AuthSession = type({
  session: { id: OpaqueId, userId: OpaqueId },
  user: { id: OpaqueId, email: "string.email" },
}).or("null");
export type AuthSession = typeof AuthSession.infer;
