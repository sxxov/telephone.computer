import { type } from "arktype";

export const InternalError = type({
  "+": "reject",
  kind: "'internal_error'",
  requestId: /^[A-Za-z0-9_.:\/-]{1,128}$/,
});
export type InternalError = typeof InternalError.infer;
