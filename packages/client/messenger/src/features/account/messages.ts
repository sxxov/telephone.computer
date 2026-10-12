import { ApiError } from "../../api/client";

// Deep links Better Auth sends in its emails; the app routes them (P1-03).
export const VERIFY_LINK = "telephone-computer://verify?verified=1";
export const RESET_LINK = "telephone-computer://reset-password";

const messages: Record<string, string> = {
  EMAIL_NOT_VERIFIED: "Verify your email before signing in.",
  INVALID_EMAIL_OR_PASSWORD: "Wrong email or password.",
  USER_ALREADY_EXISTS: "An account with this email already exists.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
    "An account with this email already exists.",
  PASSWORD_TOO_SHORT: "Use a password of at least 8 characters.",
  PASSWORD_TOO_LONG: "Use a password of at most 128 characters.",
  INVALID_TOKEN: "This link has expired or was already used.",
  upgrade_required: "Update the app to use your account.",
};

/** A form failure in words; codes come from Better Auth or the client. */
export function failureText(code: string, fallback: string): string {
  return messages[code] ?? fallback;
}

/** An error thrown by a form submission, in words. */
export function errorText(error: unknown): string {
  if (error instanceof ApiError && error.code === "invalid_request")
    return "Check the email address, and use a password of 8 to 128 characters.";
  return "The account service is unavailable. Try again.";
}
