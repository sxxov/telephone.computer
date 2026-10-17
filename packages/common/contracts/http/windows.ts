import { type } from "arktype";
import { ChatKey } from "../primitives";
import { OpaqueId } from "../source";
import { HexSha256 } from "../upload";
import { QuotaExhausted, Unauthenticated } from "./errors";
import { JobId } from "./stream";

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

export const WindowParams = type({ "+": "reject", chatKey: ChatKey });

/**
 * `POST /v2/chats/{chatKey}/windows`: a live window's content-free descriptor
 * (target §4.1 step 2). The messages themselves go only to the job's worker.
 */
export const EnqueueWindow = type({
  "+": "reject",
  fromSeq: Count,
  throughSeq: Count,
  messageCount: Count,
  digest: HexSha256,
  /**
   * The window carries a remember request (P3-18): the id the device read
   * from `GET /v2/memories/remember`. The worker's extraction is asked to
   * cite that request's message.
   */
  "rememberRequestId?": OpaqueId,
}).narrow(
  (window) =>
    window.throughSeq >= window.fromSeq &&
    window.messageCount <= window.throughSeq - window.fromSeq + 1,
);
export type EnqueueWindow = typeof EnqueueWindow.infer;

/**
 * `enqueued` is a new job and `existing` the job already enqueued for the same
 * window; either way the device streams it through `jobId`. `not_entitled`:
 * no paid group the chat is assigned to can fund it (C46). `quota_exhausted`: the
 * funding Space has no messages left this period (C134), with `Retry-After` until
 * it ends. `capacity_exhausted` comes with `Retry-After`. `remember_unavailable`: the window names a remember
 * request that is not the caller's, is for another chat, or has finished or
 * expired; the device drops it.
 */
export const EnqueueWindowResult = type({
  "+": "reject",
  kind: "'enqueued'",
  jobId: JobId,
})
  .or({ "+": "reject", kind: "'existing'", jobId: JobId })
  .or({ "+": "reject", kind: "'upload_lock_required'" })
  .or({ "+": "reject", kind: "'not_entitled'" })
  .or(QuotaExhausted)
  .or({ "+": "reject", kind: "'capacity_exhausted'" })
  .or({ "+": "reject", kind: "'remember_unavailable'" })
  .or({ "+": "reject", kind: "'device_registration_required'" })
  .or(Unauthenticated);
export type EnqueueWindowResult = typeof EnqueueWindowResult.infer;

export const InvalidWindowRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidWindowRequest = typeof InvalidWindowRequest.infer;
