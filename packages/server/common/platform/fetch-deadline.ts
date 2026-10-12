import { AppError, errorFields } from "./errors";
import type { createLogger } from "./logger";

export type FetchRequest = (request: Request) => Promise<Response>;

type FetchDeadlineOptions = {
  // A positive safe integer; callers validate the value they configure.
  timeoutMs: number;
  // The AppError code and log event used when this deadline ends a request.
  code: string;
  event: string;
  logger: ReturnType<typeof createLogger>;
  // Allowlisted ids logged with the timeout, such as the tenant that stalled.
  fields?: Record<string, string>;
  // A caller's own deadline. A request it ends keeps the caller's reason.
  signal?: AbortSignal;
};

/**
 * Wraps `request` so each call, response body included, ends after
 * `timeoutMs`, or earlier when the caller's or the request's own signal aborts.
 */
export function withFetchDeadline(
  request: r<FetchRequest>,
  options: r<FetchDeadlineOptions>,
): FetchRequest {
  return async (input: Request) => {
    const timeout = AbortSignal.timeout(options.timeoutMs);
    const signal = AbortSignal.any(
      options.signal === undefined
        ? [input.signal, timeout]
        : [input.signal, options.signal, timeout],
    );
    try {
      const response = await request(new Request(input, { signal }));
      // Buffer the body under the same signal, so a body that stalls after its headers also ends.
      return new Response(await response.arrayBuffer(), response);
    } catch (error) {
      if (!timeout.aborted || signal.reason !== timeout.reason) throw error;
      // The server may still apply the request, so the outcome is unknown; it is never retried here.
      options.logger.error(options.event, {
        ...options.fields,
        ...errorFields(error),
        durationMs: options.timeoutMs,
      });
      throw new AppError(options.code, { cause: error });
    }
  };
}
