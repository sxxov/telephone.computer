import { type } from "arktype";

export const UploadLocksCommand = type({
  "+": "reject",
  kind: "'advance'",
  id: "number.integer >= 0",
  ms: "number.integer >= 0",
}).or({
  "+": "reject",
  kind: "'request'",
  id: "number.integer >= 0",
  chatKey: "string",
  method: "'POST' | 'PUT' | 'DELETE'",
  "generation?": "number.integer > 0",
});
export type UploadLocksCommand = typeof UploadLocksCommand.infer;

export const UploadLocksEvent = type({
  "+": "reject",
  event: "'api_ready'",
  port: "number.integer > 0",
})
  .or({
    "+": "reject",
    event: "'caller_ready'",
    deviceId: "string",
    pid: "number.integer > 0",
  })
  .or({
    "+": "reject",
    event: "'advanced'",
    id: "number.integer >= 0",
    now: "number.integer >= 0",
  })
  .or({
    "+": "reject",
    event: "'response'",
    id: "number.integer >= 0",
    status: "number.integer > 0",
    body: "unknown",
    durationMs: "number >= 0",
  });
export type UploadLocksEvent = typeof UploadLocksEvent.infer;

export function sendUploadLocksEvent(event: r<UploadLocksEvent>) {
  if (process.send === undefined)
    throw new Error("Upload-lock fixture requires IPC");
  process.send(event);
}
