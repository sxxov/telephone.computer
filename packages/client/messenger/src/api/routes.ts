import {
  AuthResult,
  AuthSession,
  SignInSocial,
  SignOut,
} from "@common/contracts/http/auth";
import { Me, UpdateMe, UpdateMeResult } from "@common/contracts/http/me";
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
  /** Sets the display name members of a Space see (M13). */
  updateMe: route("PATCH", "/v2/me", UpdateMe, UpdateMeResult),
  session: route("GET", "/api/auth/get-session", null, AuthSession),
  /** Signs in with the identity token a native Apple or Google sign-in returned (C126). */
  signInSocial: route(
    "POST",
    "/api/auth/sign-in/social",
    SignInSocial,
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
