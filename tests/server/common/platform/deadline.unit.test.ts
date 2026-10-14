import { expect, spyOn, test } from "bun:test";
import { runWithDeadline } from "@server/common/platform/deadline";
import { AppError } from "@server/common/platform/errors";

test("runWithDeadline aborts the work's signal at once with a parent's reason", async () => {
  const parent = new AbortController();
  const work = Promise.withResolvers<void>();
  let seen: AbortSignal | undefined;
  const result = runWithDeadline(
    (signal) => {
      seen = signal as AbortSignal;
      return work.promise;
    },
    50,
    { parent: parent.signal, onLateError: () => undefined },
  );
  const reason = new Error("cancelled");
  parent.abort(reason);
  expect(seen?.aborted).toBe(true);
  expect(seen?.reason).toBe(reason);
  await expect(result).rejects.toMatchObject({
    code: "deadline_exceeded",
    cause: reason,
  });
  work.resolve();
});

test("runWithDeadline without a parent fires the native timeout", async () => {
  const work = Promise.withResolvers<void>();
  const result = runWithDeadline(() => work.promise, 1);
  const error: unknown = await result.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(AppError);
  const cause = (error as AppError).cause;
  expect(cause).toBeInstanceOf(DOMException);
  expect((cause as DOMException).name).toBe("TimeoutError");
  work.resolve();
});

test("runWithDeadline with an already-aborted parent rejects with its reason", async () => {
  const parent = new AbortController();
  parent.abort("cancelled");
  await expect(
    runWithDeadline(() => Promise.resolve(), 50, { parent: parent.signal }),
  ).rejects.toMatchObject({ code: "deadline_exceeded", cause: "cancelled" });
});

test("runWithDeadline preserves native invalid-duration rejection", () => {
  expect(() => runWithDeadline(() => Promise.resolve(), -1)).toThrow(TypeError);
});

test("runWithDeadline returns work outcomes without retaining abort listeners", async () => {
  let removal: ReturnType<typeof spyOn> | undefined;
  const result = await runWithDeadline((signal) => {
    removal = spyOn(signal, "removeEventListener");
    return Promise.resolve(42);
  }, 50);
  expect(result).toBe(42);
  expect(removal).toHaveBeenCalledWith("abort", expect.any(Function));
  removal?.mockRestore();

  const failure = new Error("work failed");
  await expect(runWithDeadline(() => Promise.reject(failure), 50)).rejects.toBe(
    failure,
  );
  await expect(
    runWithDeadline(() => {
      throw failure;
    }, 50),
  ).rejects.toBe(failure);
});

test("runWithDeadline aborts cooperative work and reports its late rejection", async () => {
  const controller = new AbortController();
  const lateErrors: unknown[] = [];
  let aborted = false;
  const result = runWithDeadline(
    (signal) =>
      new Promise<void>((resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            aborted = true;
            reject(signal.reason);
          },
          { once: true },
        );
      }),
    50,
    {
      parent: controller.signal,
      onLateError: (error) => {
        lateErrors.push(error);
      },
    },
  );
  const reason = new Error("cancelled");
  controller.abort(reason);
  await expect(result).rejects.toMatchObject({
    code: "deadline_exceeded",
    cause: reason,
  });
  expect(aborted).toBe(true);
  expect(lateErrors).toEqual([reason]);
});

test("runWithDeadline bounds non-cooperative work and discards its late result", async () => {
  const work = Promise.withResolvers<number>();
  const result = runWithDeadline(() => work.promise, 1);
  await expect(result).rejects.toBeInstanceOf(AppError);
  work.resolve(42);
  await work.promise;
  await expect(result).rejects.toMatchObject({ code: "deadline_exceeded" });
});

test("runWithDeadline reports late failures to the callback and removes its listener", async () => {
  const controller = new AbortController();
  const work = Promise.withResolvers<void>();
  const lateErrors: unknown[] = [];
  let removal: ReturnType<typeof spyOn> | undefined;
  const result = runWithDeadline(
    (signal) => {
      removal = spyOn(signal, "removeEventListener");
      return work.promise;
    },
    50,
    {
      parent: controller.signal,
      onLateError: (error) => {
        lateErrors.push(error);
      },
    },
  );
  controller.abort();
  await expect(result).rejects.toMatchObject({ code: "deadline_exceeded" });
  expect(removal).toHaveBeenCalledWith("abort", expect.any(Function));
  removal?.mockRestore();
  const failure = new TypeError("private late message");
  work.reject(failure);
  await Promise.resolve();
  expect(lateErrors).toEqual([failure]);
});

test("runWithDeadline never starts work after an already-aborted parent", async () => {
  const controller = new AbortController();
  controller.abort();
  let called = false;
  await expect(
    runWithDeadline(
      () => {
        called = true;
        return Promise.resolve();
      },
      50,
      { parent: controller.signal },
    ),
  ).rejects.toMatchObject({ code: "deadline_exceeded" });
  expect(called).toBe(false);
});

test("runWithDeadline logs only metadata for a late rejection without a callback", async () => {
  const output = spyOn(process.stdout, "write").mockImplementation(() => true);
  try {
    const controller = new AbortController();
    const work = Promise.withResolvers<void>();
    const result = runWithDeadline(() => work.promise, 50, {
      parent: controller.signal,
    });
    controller.abort();
    await expect(result).rejects.toMatchObject({ code: "deadline_exceeded" });
    work.reject(new TypeError("private late message"));
    await Promise.resolve();
    expect(output).toHaveBeenCalledWith(
      '{"level":"error","service":"platform","event":"deadline.late_error","errorClass":"TypeError"}\n',
    );
  } finally {
    output.mockRestore();
  }
});

test("runWithDeadline consumes a throwing late-error callback", async () => {
  const output = spyOn(process.stdout, "write").mockImplementation(() => true);
  try {
    const controller = new AbortController();
    const work = Promise.withResolvers<void>();
    const result = runWithDeadline(() => work.promise, 50, {
      parent: controller.signal,
      onLateError: () => {
        throw new RangeError("private callback message");
      },
    });
    controller.abort();
    await expect(result).rejects.toMatchObject({ code: "deadline_exceeded" });
    work.reject(new Error("private late message"));
    await Promise.resolve();
    expect(output).toHaveBeenCalledWith(
      '{"level":"error","service":"platform","event":"deadline.late_error","errorClass":"Error"}\n',
    );
    expect(output).toHaveBeenCalledWith(
      '{"level":"error","service":"platform","event":"deadline.callback_error","errorClass":"RangeError"}\n',
    );
  } finally {
    output.mockRestore();
  }
});

test("runWithDeadline drops unsafe late-error metadata and records callback failures", async () => {
  const lines: string[] = [];
  const output = spyOn(process.stdout, "write").mockImplementation((line) => {
    lines.push(String(line));
    return true;
  });
  const unhandled: unknown[] = [];
  const capture = (error: unknown) => {
    unhandled.push(error);
  };
  process.on("unhandledRejection", capture);
  try {
    const controller = new AbortController();
    const work = Promise.withResolvers<void>();
    const result = runWithDeadline(() => work.promise, 50, {
      parent: controller.signal,
      onLateError: () => {
        throw new AppError("private callback code", {});
      },
    });
    controller.abort();
    await expect(result).rejects.toMatchObject({ code: "deadline_exceeded" });
    const failure = new AppError("private late code", {});
    failure.name = "private late class";
    work.reject(failure);
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    expect(lines.map((line: string) => JSON.parse(line))).toEqual([
      {
        level: "error",
        service: "platform",
        event: "deadline.late_error",
        droppedFields: 2,
      },
      {
        level: "error",
        service: "platform",
        event: "deadline.callback_error",
        errorClass: "AppError",
        droppedFields: 1,
      },
    ]);
    expect(lines.join("")).not.toContain("private");
    expect(unhandled).toEqual([]);
  } finally {
    process.removeListener("unhandledRejection", capture);
    output.mockRestore();
  }
});
