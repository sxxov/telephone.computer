import { type } from "arktype";

export const GroupCallerResult = type({
  chatKey: "string",
  assigned: "boolean",
  accessEpoch: "number.integer >= 0",
});

export const SafeGroupCause = type({
  errorClass: "string",
  "code?": "string",
  "+": "reject",
});

export const GroupCallerEvent = type({ event: "'ready'" })
  .or({ event: "'done'", results: GroupCallerResult.array() })
  .or({
    event: "'failed'",
    phase: "'configure' | 'execute'",
    errorClass: "string",
    message: "string",
    "stack?": "string",
    "path?": "string",
    "status?": "number.integer >= 100",
    "requestId?": "string",
    "cause?": SafeGroupCause,
  });
