import { SendEmailPayload } from "@server/common/jobs/kinds";
import { type } from "arktype";

export const AuthHarnessEvent = type({
  "+": "reject",
  event: "'ready'",
  port: "number.integer > 0",
}).or({
  "+": "reject",
  event: "'mail'",
  payload: SendEmailPayload,
});
export type AuthHarnessEvent = typeof AuthHarnessEvent.infer;

export const AuthHarnessCommand = type({
  "+": "reject",
  kind: "'advance'",
  ms: "number.integer >= 0",
});
