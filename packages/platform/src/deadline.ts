import { AppError, errorFields } from "./errors";
import { createLogger } from "./logger";

const logger = createLogger({ service: "platform", strict: false });

/**
 * @public
 * platform API (P0-06); no external caller yet, runWithDeadline uses it internally; remove this tag when P1-02/P1-07 call it directly, or drop the export at P3-08 if none does
 */
export function deadline(ms: number, parent?: r<AbortSignal>): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return parent ? AbortSignal.any([parent, timeout]) : timeout;
}

type DeadlineOptions = {
  parent?: AbortSignal;
  onLateError?: (error: unknown) => void;
};

export function runWithDeadline<T>(
  work: r<(signal: r<AbortSignal>) => Promise<T>>,
  ms: number,
  options: r<DeadlineOptions> = {},
): Promise<T> {
  const signal = deadline(ms, options.parent);
  return new Promise<T>(
    (
      resolve: r<(value: T | PromiseLike<T>) => void>,
      reject: r<(error: unknown) => void>,
    ) => {
      let settled = false;
      function abort() {
        settled = true;
        signal.removeEventListener("abort", abort);
        reject(new AppError("deadline_exceeded", { cause: signal.reason }));
      }
      function failed(error: unknown) {
        if (!settled) {
          settled = true;
          signal.removeEventListener("abort", abort);
          reject(error);
          return;
        }
        try {
          if (options.onLateError) options.onLateError(error);
          else logger.error("deadline.late_error", errorFields(error));
        } catch (callbackError) {
          logger.error("deadline.late_error", errorFields(error));
          logger.error("deadline.callback_error", errorFields(callbackError));
        }
      }
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) {
        abort();
        return;
      }
      try {
        void work(signal).then((value) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", abort);
          resolve(value);
        }, failed);
      } catch (error) {
        failed(error);
      }
    },
  );
}
