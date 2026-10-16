import type { PushRegistrationOutcome } from "./unlink";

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
