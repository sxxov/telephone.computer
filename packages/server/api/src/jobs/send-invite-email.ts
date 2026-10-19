import type { ControlDb } from "@server/common/control-db/client";
import {
  markInviteEmailed,
  readInviteForEmail,
} from "@server/common/control-db/queries/group-invite-emails";
import { SendInviteEmailPayload } from "@server/common/jobs/kinds";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import type { EmailSender } from "../adapters/email";
import type { ControlHandler } from "../schedulers/control-jobs";
import { inviteEmail, inviteEmailKey } from "./invite-email";

type SendDeps = {
  sender: EmailSender;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
};

/**
 * `send_invite_email` (C137): claim (the job's lease) → send → mark sent, never a network call inside a
 * transaction. An invite answered, revoked, expired or renewed since, or this round already emailed, completes
 * with nothing sent. The provider's idempotency key names the round, so a job retried after a crash between the
 * send and the mark sends one email. A refusal for good (a bad address, an unverified domain) fails the job; a
 * provider that stays unavailable throws, and the runner retries with backoff. Logs carry ids and kinds only.
 */
export function createSendInviteEmailHandler(
  deps: r<SendDeps>,
  control: ControlDb,
): ControlHandler {
  return async (job, signal) => {
    const { invitationId, sentAt } = SendInviteEmailPayload.assert(
      JSON.parse(job.payload),
    );
    const facts = await readInviteForEmail(
      control,
      invitationId,
      sentAt,
      deps.clock.now(),
    );
    if (facts === undefined) {
      deps.logger.info("email.invite_skipped", { jobId: job.id });
      return { kind: "complete", resultSummary: { processedCount: 0 } };
    }
    const outcome = await deps.sender.send(
      inviteEmail(facts),
      inviteEmailKey(invitationId, sentAt),
      signal,
    );
    if (outcome.kind === "rejected") {
      deps.logger.warn("email.invite_rejected", {
        jobId: job.id,
        status: outcome.status,
      });
      return { kind: "failed", errorCode: "email_rejected" };
    }
    await markInviteEmailed(
      control,
      invitationId,
      sentAt,
      deps.clock.now(),
      signal,
    );
    deps.logger.info("email.invite_sent", { jobId: job.id });
    return { kind: "complete", resultSummary: { processedCount: 1 } };
  };
}
