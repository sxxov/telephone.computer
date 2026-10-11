import { expect, spyOn, test } from "bun:test";
import { retry } from "@server/common/platform/retry";

test("retry returns an immediate success without sleeping", async () => {
  let sleeps = 0;
  const value = await retry(async () => "done", {
    attempts: 3,
    baseMs: 10,
    maxMs: 30,
    signal: new AbortController().signal,
    isRetryable: () => true,
    random: () => 0.5,
    sleep: async () => {
      sleeps++;
    },
  });
  expect(value).toBe("done");
  expect(sleeps).toBe(0);
});

test("retry applies bounded exponential full jitter with fixed randomness", async () => {
  const delays: number[] = [];
  let calls = 0;
  const value = await retry(
    async () => {
      if (++calls < 5) throw new Error("retry");
      return "done";
    },
    {
      attempts: 5,
      baseMs: 10,
      maxMs: 25,
      signal: new AbortController().signal,
      isRetryable: () => true,
      random: () => 0.5,
      sleep: async (ms: number) => {
        delays.push(ms);
      },
    },
  );
  expect(value).toBe("done");
  expect(calls).toBe(5);
  expect(delays).toEqual([5, 10, 12.5, 12.5]);
  for (const [attempt, delay] of delays.entries())
    expect(delay).toBeLessThanOrEqual(Math.min(25, 10 * 2 ** attempt));
});

test("retry-after overrides jitter including a zero delay", async () => {
  const delays: number[] = [];
  let calls = 0;
  const failure = new Error("retry");
  await retry(
    async () => {
      if (++calls < 3) throw failure;
      return true;
    },
    {
      attempts: 3,
      baseMs: 10,
      maxMs: 20,
      signal: new AbortController().signal,
      isRetryable: () => true,
      retryAfterMs: (error: unknown) => {
        expect(error).toBe(failure);
        return calls === 1 ? 100 : 0;
      },
      random: () => {
        throw new Error("random must not run");
      },
      sleep: async (ms: number) => {
        delays.push(ms);
      },
    },
  );
  expect(delays).toEqual([100, 0]);
});

test("retry stops immediately on a nonretryable error", async () => {
  const error = new TypeError("permanent");
  let calls = 0;
  await expect(
    retry(
      async () => {
        calls++;
        throw error;
      },
      {
        attempts: 3,
        baseMs: 10,
        maxMs: 20,
        signal: new AbortController().signal,
        isRetryable: () => false,
        sleep: async () => {
          throw new Error("must not sleep");
        },
        random: () => 0,
      },
    ),
  ).rejects.toBe(error);
  expect(calls).toBe(1);
});

test("retry exhausts total attempts and rethrows the last error", async () => {
  const errors = [new Error("first"), new Error("last")];
  let calls = 0;
  let sleeps = 0;
  await expect(
    retry(
      async () => {
        const error = errors[calls++];
        if (error === undefined)
          throw new Error("Unexpected extra retry attempt");
        throw error;
      },
      {
        attempts: 2,
        baseMs: 10,
        maxMs: 20,
        signal: new AbortController().signal,
        isRetryable: () => true,
        random: () => 0,
        sleep: async () => {
          sleeps++;
        },
      },
    ),
  ).rejects.toBe(errors[1]);
  expect(calls).toBe(2);
  expect(sleeps).toBe(1);
});

test("retry stops before work when already aborted", async () => {
  const controller = new AbortController();
  const reason = new Error("cancelled");
  controller.abort(reason);
  let calls = 0;
  await expect(
    retry(
      async () => {
        calls++;
      },
      {
        attempts: 2,
        baseMs: 10,
        maxMs: 20,
        signal: controller.signal,
        isRetryable: () => true,
        random: () => 0,
        sleep: async () => {},
      },
    ),
  ).rejects.toBe(reason);
  expect(calls).toBe(0);
});

test("retry stops with the abort reason during an injected sleep", async () => {
  const controller = new AbortController();
  const reason = new Error("cancelled");
  let calls = 0;
  await expect(
    retry(
      async () => {
        calls++;
        throw new Error("retry");
      },
      {
        attempts: 3,
        baseMs: 10,
        maxMs: 20,
        signal: controller.signal,
        isRetryable: () => true,
        random: () => 0,
        sleep: async (_ms: number, signal: r<AbortSignal>) => {
          controller.abort(reason);
          signal.throwIfAborted();
        },
      },
    ),
  ).rejects.toBe(reason);
  expect(calls).toBe(1);
});

test("retry default sleep cancels its timer and removes the abort listener", async () => {
  const controller = new AbortController();
  const reason = new Error("cancelled");
  const clear = spyOn(globalThis, "clearTimeout");
  const remove = spyOn(controller.signal, "removeEventListener");
  let calls = 0;
  try {
    await expect(
      retry(
        async () => {
          calls++;
          throw new Error("retry");
        },
        {
          attempts: 2,
          baseMs: 1000,
          maxMs: 1000,
          signal: controller.signal,
          isRetryable: () => {
            queueMicrotask(() => controller.abort(reason));
            return true;
          },
          random: () => 0.5,
        },
      ),
    ).rejects.toBe(reason);
    expect(calls).toBe(1);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    clear.mockRestore();
    remove.mockRestore();
  }
});

test("retry observes cancellation after work resolves", async () => {
  const controller = new AbortController();
  const reason = new Error("cancelled");
  await expect(
    retry(
      async () => {
        controller.abort(reason);
        return "done";
      },
      {
        attempts: 1,
        baseMs: 0,
        maxMs: 0,
        signal: controller.signal,
        isRetryable: () => false,
      },
    ),
  ).rejects.toBe(reason);
});

test("retry rejects invalid operational limits before work", async () => {
  for (const limits of [
    { attempts: 0, baseMs: 10, maxMs: 20 },
    { attempts: 1.5, baseMs: 10, maxMs: 20 },
    { attempts: 1, baseMs: -1, maxMs: 20 },
    { attempts: 1, baseMs: 1, maxMs: Infinity },
  ]) {
    await expect(
      retry(async () => "unused", {
        ...limits,
        signal: new AbortController().signal,
        isRetryable: () => true,
      }),
    ).rejects.toBeInstanceOf(RangeError);
  }
});

test("retry rejects invalid random samples and retry-after delays", async () => {
  for (const sample of [-1, 1, NaN]) {
    await expect(
      retry(
        async () => {
          throw new Error("retry");
        },
        {
          attempts: 2,
          baseMs: 1,
          maxMs: 2,
          signal: new AbortController().signal,
          isRetryable: () => true,
          random: () => sample,
          sleep: async () => {},
        },
      ),
    ).rejects.toBeInstanceOf(RangeError);
  }
  await expect(
    retry(
      async () => {
        throw new Error("retry");
      },
      {
        attempts: 2,
        baseMs: 1,
        maxMs: 2,
        signal: new AbortController().signal,
        isRetryable: () => true,
        retryAfterMs: () => -1,
        sleep: async () => {},
      },
    ),
  ).rejects.toBeInstanceOf(RangeError);
});
