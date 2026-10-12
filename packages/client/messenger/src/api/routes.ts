import {
  AuthResult,
  AuthSession,
  RequestPasswordReset,
  ResetPassword,
  SendVerificationEmail,
  SignInEmail,
  SignOut,
  SignUpEmail,
} from "@common/contracts/http/auth";
import { Me } from "@common/contracts/http/me";
import type { ApiRoute } from "./client";
import type { Type } from "arktype";

function route<Req, Res extends Type>(
  method: ApiRoute<Req, Res>["method"],
  path: string,
  request: Type<Req> | null,
  response: Res,
): ApiRoute<Req, Res> {
  return { method, path, request, response };
}

/** The API routes the app calls. */
export const routes = {
  me: route("GET", "/v2/me", null, Me),
  session: route("GET", "/api/auth/get-session", null, AuthSession),
  signUp: route("POST", "/api/auth/sign-up/email", SignUpEmail, AuthResult),
  signIn: route("POST", "/api/auth/sign-in/email", SignInEmail, AuthResult),
  sendVerification: route(
    "POST",
    "/api/auth/send-verification-email",
    SendVerificationEmail,
    AuthResult,
  ),
  requestPasswordReset: route(
    "POST",
    "/api/auth/request-password-reset",
    RequestPasswordReset,
    AuthResult,
  ),
  resetPassword: route(
    "POST",
    "/api/auth/reset-password",
    ResetPassword,
    AuthResult,
  ),
  signOut: route("POST", "/api/auth/sign-out", SignOut, AuthResult),
};
