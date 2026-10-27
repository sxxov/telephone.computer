import { ApiError } from "../../api/client";
import { SOMETHING_WENT_WRONG, updateTheApp } from "../../lib/copy";

const messages: Record<string, string> = {
  unavailable: "Signing in with that provider is not available on this phone.",
  INVALID_TOKEN: "That sign-in could not be verified. Try again.",
  upgrade_required: updateTheApp("use your account"),
};

/** A sign-in failure in words; codes come from Better Auth or the client. */
export function failureText(code: string, fallback: string): string {
  return messages[code] ?? fallback;
}

/** An error thrown by a sign-in, in words. */
export function errorText(error: unknown): string {
  if (error instanceof ApiError && error.code === "timeout")
    return "The account service did not answer. Check your connection and try again.";
  if (error instanceof ApiError)
    return "The account service is unavailable. Try again.";
  return SOMETHING_WENT_WRONG;
}
