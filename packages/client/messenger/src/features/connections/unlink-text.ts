import type { PushRegistrationOutcome } from "./unlink";

/** The question asked before an account is unlinked: what is erased, and that it cannot be undone. */
export function unlinkQuestion(name: string): string {
  return `Unlink ${name}? It is logged out and this phone erases its chats, history and sign-in. Your memories on our servers stay. You can link it again later; the history it had must be fetched again, and what ${name} no longer holds is gone.`;
}

/** What an unlink answered, in words; "" before one ran or while it runs. */
export function unlinkText(
  name: string,
  state: r<{
    isError: boolean;
    data: { pushRegistration: PushRegistrationOutcome } | undefined;
  }>,
): string {
  if (state.isError)
    return `Could not unlink ${name}. Nothing was changed. Try again.`;
  if (state.data === undefined) return "";
  return state.data.pushRegistration === "kept"
    ? `${name} is unlinked. Notifications for it could not be switched off yet; they stop when this phone next reaches the notification service.`
    : `${name} is unlinked.`;
}
