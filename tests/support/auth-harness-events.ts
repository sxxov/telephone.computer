import { type } from "arktype";

export const AuthHarnessEvent = type({
  "+": "reject",
  event: "'ready'",
  port: "number.integer > 0",
});
export type AuthHarnessEvent = typeof AuthHarnessEvent.infer;

export const AuthHarnessCommand = type({
  "+": "reject",
  kind: "'advance'",
  ms: "number.integer >= 0",
});
