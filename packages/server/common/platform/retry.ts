type RetryOptions = {
  attempts: number;
  baseMs: number;
  maxMs: number;
  isRetryable: (error: unknown) => boolean;
  retryAfterMs?: (error: unknown) => number | undefined;
  signal: AbortSignal;
  random?: () => number;
  sleep?: (ms: number, signal: r<AbortSignal>) => Promise<void>;
};

function sleep(ms: number, signal: r<AbortSignal>): Promise<void> {
  signal.throwIfAborted();
  return new Promise(
    (resolve: r<() => void>, reject: r<(reason: unknown) => void>) => {
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", abort);
        resolve();
      }, ms);
      function abort() {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        reject(signal.reason);
      }
      signal.addEventListener("abort", abort, { once: true });
    },
  );
}

function validateOptions(options: r<RetryOptions>) {
  if (!Number.isInteger(options.attempts) || options.attempts < 1) {
    throw new RangeError("Retry attempts must be a positive integer");
  }
  for (const ms of [options.baseMs, options.maxMs]) {
    if (!Number.isFinite(ms) || ms < 0)
      throw new RangeError("Retry delays must be finite and nonnegative");
  }
}

export async function retry<T>(
  fn: r<() => Promise<T>>,
  options: r<RetryOptions>,
): Promise<T> {
  validateOptions(options);
  const random = options.random ?? Math.random;
  const wait = options.sleep ?? sleep;
  let backoff = Math.min(options.maxMs, options.baseMs);
  for (let attempt = 0; ; attempt++) {
    options.signal.throwIfAborted();
    try {
      const result = await fn();
      options.signal.throwIfAborted();
      return result;
    } catch (error) {
      options.signal.throwIfAborted();
      if (attempt + 1 === options.attempts || !options.isRetryable(error))
        throw error;
      const retryAfter = options.retryAfterMs?.(error);
      const sample = retryAfter === undefined ? random() : 0;
      if (!Number.isFinite(sample) || sample < 0 || sample >= 1) {
        throw new RangeError("Retry random must be in [0, 1)");
      }
      const delay = retryAfter ?? sample * backoff;
      if (!Number.isFinite(delay) || delay < 0)
        throw new RangeError("Retry delay must be finite and nonnegative");
      await wait(delay, options.signal);
      backoff = Math.min(options.maxMs, backoff * 2);
    }
  }
}
