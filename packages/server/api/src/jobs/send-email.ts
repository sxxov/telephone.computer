import { SendEmailPayload } from "@server/common/jobs/kinds";
import type { MailSender } from "../mail/smtp";
import type { ControlHandler } from "../schedulers/control-jobs";

export function createSendEmailHandler(sender: r<MailSender>): ControlHandler {
  return async (job, signal) => {
    const payload = SendEmailPayload.assert(JSON.parse(job.payload));
    await sender(payload, signal);
    return { kind: "complete", resultSummary: { processedCount: 1 } };
  };
}
