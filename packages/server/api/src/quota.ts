import type { QuotaExhausted } from "@common/contracts/http/errors";
import type { Context } from "hono";
import type { ApiEnvironment } from "./app";
import { QUOTA_RETRY_AFTER_MIN_SECONDS } from "./limits";

/** A query's answer when the funding Space has no messages left: `resetsAt` is the end of its period, in epoch milliseconds. */
export type QuotaRefused = { kind: "quota_exhausted"; resetsAt: number };

/**
 * The refusal a route answers when the funding Space has no messages left (C134): 429 with the contract's body and
 * a `Retry-After` until its period ends. A renewal or an upgrade ends it sooner, which the change feed tells the
 * devices, so a device does not poll. Never for work already accepted.
 */
export function quotaRefusal(
  context: Context<ApiEnvironment>,
  refused: r<QuotaRefused>,
  now: number,
): Response {
  const body: QuotaExhausted = {
    kind: "quota_exhausted",
    resetsAt: new Date(refused.resetsAt).toISOString(),
  };
  context.header(
    "retry-after",
    String(
      Math.max(
        QUOTA_RETRY_AFTER_MIN_SECONDS,
        Math.ceil((refused.resetsAt - now) / 1000),
      ),
    ),
  );
  return context.json(body, 429);
}

/** A route's result type: the contract's, with the Space's refusal as a query answers it (epoch time, not a date string). */
export type WithQuotaRefused<T> =
  Exclude<T, { kind: "quota_exhausted" }> | QuotaRefused;
