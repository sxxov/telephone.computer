import { type } from "arktype";
import {
  AUTH_LINK_MAX_LENGTH,
  AUTH_NAME_MAX_LENGTH,
  AUTH_PASSWORD_MAX_LENGTH,
  AUTH_PASSWORD_MIN_LENGTH,
} from "../limits";
import { OpaqueId } from "../source";

// Better Auth's email and password endpoints under /api/auth (P1-03), as the
// app calls them. The API serves them from the library, not from these schemas.

const Email = type("string.email");
const Password = type("string")
  .atLeastLength(AUTH_PASSWORD_MIN_LENGTH)
  .atMostLength(AUTH_PASSWORD_MAX_LENGTH);
const AppLink = type("string > 0").atMostLength(AUTH_LINK_MAX_LENGTH);

export const SignUpEmail = type({
  "+": "reject",
  name: type("string > 0").atMostLength(AUTH_NAME_MAX_LENGTH),
  email: Email,
  password: Password,
  callbackURL: AppLink,
});
export type SignUpEmail = typeof SignUpEmail.infer;

export const SignInEmail = type({
  "+": "reject",
  email: Email,
  password: type("string > 0").atMostLength(AUTH_PASSWORD_MAX_LENGTH),
});
export type SignInEmail = typeof SignInEmail.infer;

export const SendVerificationEmail = type({
  "+": "reject",
  email: Email,
  callbackURL: AppLink,
});
export type SendVerificationEmail = typeof SendVerificationEmail.infer;

export const RequestPasswordReset = type({
  "+": "reject",
  email: Email,
  redirectTo: AppLink,
});
export type RequestPasswordReset = typeof RequestPasswordReset.infer;

export const ResetPassword = type({
  "+": "reject",
  newPassword: Password,
  token: AppLink,
});
export type ResetPassword = typeof ResetPassword.infer;

export const SignOut = type({ "+": "reject" });
export type SignOut = typeof SignOut.infer;

/**
 * Every /api/auth answer. Success (200) bodies are not read; a failure carries
 * the library's error `code`, for example EMAIL_NOT_VERIFIED.
 */
export const AuthResult = type({ "code?": "string" });
export type AuthResult = typeof AuthResult.infer;

/** GET /api/auth/get-session: the signed-in session, or null. */
export const AuthSession = type({
  session: { id: OpaqueId, userId: OpaqueId },
  user: { id: OpaqueId, email: Email },
}).or("null");
export type AuthSession = typeof AuthSession.infer;
