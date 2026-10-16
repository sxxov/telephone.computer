import { type } from "arktype";

export const AuthHarnessEvent = type({
  "+": "reject",
  event: "'ready'",
  port: "number.integer > 0",
}).or({
  // The API has moved its clock and run its ticks for an advance command.
  "+": "reject",
  event: "'advanced'",
});
export type AuthHarnessEvent = typeof AuthHarnessEvent.infer;

export const AuthHarnessCommand = type({
  "+": "reject",
  kind: "'advance'",
  ms: "number.integer >= 0",
});
