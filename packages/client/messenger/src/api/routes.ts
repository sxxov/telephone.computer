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
import { PushCapabilityResult } from "@common/contracts/http/push";
import {
  RefineSuggestion,
  RefineSuggestionResult,
} from "@common/contracts/http/refine";
import type { ApiRoute } from "./client";
import type { Type } from "arktype";

/** One API route: its method, path, request schema and response schema. */
export function route<Req, Res extends Type>(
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
  /** A short-lived capability for this device to register with the notification relay (M4a). */
  pushCapability: route(
    "POST",
    "/v2/devices/push-capability",
    null,
    PushCapabilityResult,
  ),
  /**
   * The magic wand's `refine` job (P3-07): content-free; the draft and the
   * instruction go only to the job's worker, in its `draft` frame.
   */
  refine: route(
    "POST",
    "/v2/suggestions/refine",
    RefineSuggestion,
    RefineSuggestionResult,
  ),
};
