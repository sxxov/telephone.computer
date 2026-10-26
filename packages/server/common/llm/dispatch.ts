import type { Clock } from "@server/common/platform/clock";
import { retry } from "@server/common/platform/retry";
import type { LlmTransport } from "./openai";
import type { createBreaker, createRateLimiter } from "./resilience";
import { costOf, NO_USAGE, unknownUsage, type Outcome } from "./result";
import { spendLimitCode } from "./spend-limit";

export type RetryLimits = {
  attempts: number;
  baseMs: number;
  maxMs: number;
  maxRetryAfterMs: number;
  bucketWaits: number;
  bucketMaxWaitMs: number;
};

export type Sleep = (ms: number, signal: r<AbortSignal>) => Promise<void>;

export type DispatchContext = {
  transport: LlmTransport;
  clock: Clock;
  limiter: ReturnType<typeof createRateLimiter>;
  breaker: ReturnType<typeof createBreaker>;
  limits: RetryLimits;
  sleep?: Sleep;
  random?: () => number;
};

type DispatchPlan<T> = {
  tenantId: string;
  signal: AbortSignal;
  timeoutMs: number;
  reservedCostMicros: number;
  requestId: string;
  build: (signal: AbortSignal, clientRequestId: string) => Request;
  // Reads a 200 response; a transport error while reading means a funded request.
  read: (response: Response) => Promise<Outcome<T>>;
};

// Counts every request sent, across retries and tool-loop turns.
export type DispatchState = { requests: number };

class HttpRetry extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number | undefined,
  ) {
    super(`http_${status}`);
  }
}

// OpenAI refused for the project's spend limit: not retried, and no Retry-After is slept.
class SpendLimited extends Error {
  constructor(readonly limitCode: string) {
    super(limitCode);
  }
}

class Refusal extends Error {
  constructor(
    readonly kind: "rate_limited" | "provider_error",
    readonly code: string,
  ) {
    super(code);
  }
}

class BucketWait extends Error {
  constructor(readonly waitMs: number) {
    super("bucket_wait");
  }
}

class TransportFailure extends Error {
  constructor(
    readonly timedOut: boolean,
    options: r<ErrorOptions>,
  ) {
    super(timedOut ? "timeout" : "transport", options);
  }
}

type Attempt<T> = { funded: boolean; outcome: Outcome<T> | undefined };

function delay(value: string | null, unitMs: number): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount * unitMs : undefined;
}

// OpenAI may send retry-after-ms; Retry-After is seconds or an HTTP date.
function retryAfterMs(headers: Headers, clock: Clock): number | undefined {
  const value = headers.get("retry-after");
  const date = value === null ? Number.NaN : Date.parse(value);
  return (
    delay(headers.get("retry-after-ms"), 1) ??
    delay(value, 1000) ??
    (Number.isFinite(date) ? Math.max(0, date - clock.now()) : undefined)
  );
}

function retryOptions(context: r<DispatchContext>, signal: AbortSignal) {
  return {
    signal,
    ...(context.sleep === undefined ? {} : { sleep: context.sleep }),
    ...(context.random === undefined ? {} : { random: context.random }),
  };
}

async function reserve<T>(
  context: r<DispatchContext>,
  plan: r<DispatchPlan<T>>,
) {
  try {
    await retry(
      async () => {
        const wait = context.limiter.reserve(
          plan.tenantId,
          plan.reservedCostMicros,
        );
        if (wait > 0) throw new BucketWait(wait);
      },
      {
        ...retryOptions(context, plan.signal),
        attempts: context.limits.bucketWaits + 1,
        baseMs: 0,
        maxMs: 0,
        isRetryable: (error: unknown) =>
          error instanceof BucketWait &&
          error.waitMs <= context.limits.bucketMaxWaitMs,
        retryAfterMs: (error: unknown) =>
          error instanceof BucketWait ? error.waitMs : undefined,
      },
    );
  } catch (error) {
    if (error instanceof BucketWait)
      throw new Refusal("rate_limited", "bucket_wait");
    throw error;
  }
}

// Only network errors and aborts are expected from the transport; anything else is a bug.
function transportFailure<T>(
  context: r<DispatchContext>,
  plan: r<DispatchPlan<T>>,
  attempt: wr<Attempt<T>>,
  error: unknown,
): unknown {
  const timedOut =
    error instanceof DOMException &&
    (error.name === "TimeoutError" || error.name === "AbortError");
  if (!timedOut && !(error instanceof TypeError)) return error;
  attempt.funded = true;
  if (!plan.signal.aborted) context.breaker.failure();
  return new TransportFailure(timedOut, { cause: error });
}

async function send<T>(
  context: r<DispatchContext>,
  plan: r<DispatchPlan<T>>,
  state: wr<DispatchState>,
  attempt: wr<Attempt<T>>,
): Promise<Outcome<T>> {
  if (!context.breaker.admit())
    throw new Refusal("provider_error", "breaker_open");
  await reserve(context, plan);
  if (!context.breaker.admit()) {
    context.limiter.refund(plan.tenantId, plan.reservedCostMicros);
    throw new Refusal("provider_error", "breaker_open");
  }
  const clientRequestId = `${plan.requestId}.${state.requests}`;
  state.requests += 1;
  const signal = AbortSignal.any([
    plan.signal,
    AbortSignal.timeout(plan.timeoutMs),
  ]);
  let response: Response;
  try {
    response = await context.transport(plan.build(signal, clientRequestId));
  } catch (error) {
    throw transportFailure(context, plan, attempt, error);
  }
  if (response.status === 200) {
    context.breaker.success();
    attempt.funded = true;
    let outcome: Outcome<T>;
    try {
      outcome = await plan.read(response);
    } catch (error) {
      throw transportFailure(context, plan, attempt, error);
    }
    attempt.outcome = outcome;
    context.limiter.refund(
      plan.tenantId,
      plan.reservedCostMicros - costOf(outcome.usage),
    );
    return outcome;
  }
  const status = response.status;
  // A 429 body is read (bounded) to tell a spend limit from a rate limit; any other error body is dropped.
  const limitCode = status === 429 ? await spendLimitCode(response) : undefined;
  if (status !== 429) await response.body?.cancel();
  // An HTTP error answer means the provider did not run the request: nothing was funded.
  context.limiter.refund(plan.tenantId, plan.reservedCostMicros);
  if (limitCode !== undefined) {
    // The provider answered, so the circuit stays closed.
    context.breaker.success();
    throw new SpendLimited(limitCode);
  }
  if (status === 429)
    throw new HttpRetry(status, retryAfterMs(response.headers, context.clock));
  if (status >= 500) {
    context.breaker.failure();
    throw new HttpRetry(status, retryAfterMs(response.headers, context.clock));
  }
  context.breaker.success();
  return {
    kind: "provider_error",
    retryable: false,
    usage: NO_USAGE,
    code: `http_${status}`,
  };
}

type Failure = Exclude<Outcome<never>, { kind: "ok" }>;

function failed(
  reservedCostMicros: number,
  signal: AbortSignal,
  funded: boolean,
  error: unknown,
): Failure {
  if (error instanceof HttpRetry)
    return {
      kind: error.status === 429 ? "rate_limited" : "provider_error",
      retryable: true,
      usage: NO_USAGE,
      code: `http_${error.status}`,
    };
  if (error instanceof SpendLimited)
    return {
      kind: "spend_limited",
      retryable: true,
      usage: NO_USAGE,
      code: error.limitCode,
    };
  if (error instanceof Refusal)
    return {
      kind: error.kind,
      retryable: true,
      usage: NO_USAGE,
      code: error.code,
    };
  if (error instanceof TransportFailure)
    return {
      kind: error.timedOut ? "timeout" : "provider_error",
      retryable: true,
      usage: unknownUsage(reservedCostMicros),
      code: error.timedOut ? "timeout" : "transport",
    };
  if (signal.aborted && error === signal.reason)
    return {
      kind: "timeout",
      retryable: true,
      usage: funded ? unknownUsage(reservedCostMicros) : NO_USAGE,
      code: "aborted",
    };
  throw error;
}

// Sends one logical request. 429 and 5xx answers are retried, honouring Retry-After,
// because the provider did not run them; a 429 for the spend limit is not (`spend_limited`). A request that may have been funded (a
// timeout or dropped connection after sending, or a 200 whose body is unusable) is
// never sent again: its typed result carries unknown usage and the reserved cost.
export async function dispatch<T>(
  context: r<DispatchContext>,
  plan: r<DispatchPlan<T>>,
  state: wr<DispatchState>,
): Promise<Outcome<T>> {
  const attempt: Attempt<T> = { funded: false, outcome: undefined };
  try {
    return await retry(() => send(context, plan, state, attempt), {
      ...retryOptions(context, plan.signal),
      attempts: context.limits.attempts,
      baseMs: context.limits.baseMs,
      maxMs: context.limits.maxMs,
      isRetryable: (error: unknown) =>
        error instanceof HttpRetry &&
        (error.retryAfterMs === undefined ||
          error.retryAfterMs <= context.limits.maxRetryAfterMs),
      retryAfterMs: (error: unknown) =>
        error instanceof HttpRetry ? error.retryAfterMs : undefined,
    });
  } catch (error) {
    // A result that arrived just before the caller aborted is kept, not discarded.
    if (attempt.outcome !== undefined) return attempt.outcome;
    return failed(plan.reservedCostMicros, plan.signal, attempt.funded, error);
  }
}
