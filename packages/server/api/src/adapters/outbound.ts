import type { Clock } from "@server/common/platform/clock";
import type { FetchRequest } from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import type { Env } from "../env";
import { emailSender } from "./email";
import { notificationRelay } from "./notification-relay";

/**
 * The outside services the API's jobs call, from its settings: the notification relay (when push is configured)
 * and the email provider for invite emails (C137). With no provider, email is off, which is logged once here, at
 * boot; invites still show in the invitee's app.
 */
export function outboundServices(
  env: r<Env>,
  request: r<FetchRequest>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const email = emailSender(env, request, logger);
  if (email === undefined) logger.info("email.off", {});
  return { relay: notificationRelay(env, request, clock, logger), email };
}

/** Whether invites enqueue their email jobs: an email provider is set (C137). */
export function inviteEmailsOn(
  env: r<Pick<Env, "EMAIL_API_KEY" | "EMAIL_FROM">>,
): boolean {
  return env.EMAIL_API_KEY !== undefined && env.EMAIL_FROM !== undefined;
}
