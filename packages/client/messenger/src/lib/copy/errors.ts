/**
 * Sentences several features say alike. A feature words only what is its own;
 * what the app says the same way everywhere is said here, once.
 */

/** The label of the action that asks again after a failed read. */
export const TRY_AGAIN = "Try again";

/** The server no longer knows this phone's session. */
export const SESSION_ENDED = "Your session ended. Sign in again.";

/** The chat app did not answer a request the app made through it. */
export const CHAT_APP_UNREACHABLE =
  "The chat app isn't reachable right now. Try again in a moment.";

/** A failure with no more to say. */
export const SOMETHING_WENT_WRONG = "Something went wrong. Try again.";

/** The Space service shed the request for now. */
export const SPACE_SERVICE_BUSY =
  "The Space service is busy. Try again shortly.";

/** A call that did not get an answer: "Could not reach your account. Try again." */
export function couldNotReach(what: string): string {
  return `Could not reach ${what}. Try again.`;
}

/** An app too old for a call: "Update the app to use Spaces." */
export function updateTheApp(to: string): string {
  return `Update the app to ${to}.`;
}
