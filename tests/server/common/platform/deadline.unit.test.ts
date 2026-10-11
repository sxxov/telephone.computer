import { expect, spyOn, test } from "bun:test";
import { deadline, runWithDeadline } from "@server/common/platform/deadline";
import { AppError } from "@server/common/platform/errors";

test("deadline propagates a parent abort immediately with its reason", () => {
  const parent = new AbortController();
  const signal = deadline(50, parent.signal);
  const reason = new Error("cancelled");
  parent.abort(reason);
  expect(signal.aborted).toBe(true);
  expect(signal.reason).toBe(reason);
});

test("deadline without a parent fires its native timeout", async () => {
  const signal = deadline(1);
  await new Promise<void>((resolve: r<() => void>) => {
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
  expect(signal.aborted).toBe(true);
  expect(signal.reason).toBeInstanceOf(DOMException);
  expect(signal.reason.name).toBe("TimeoutError");
});

test("deadline with an already-aborted parent is aborted at once", () => {
  const parent = new AbortController();
  parent.abort("cancelled");
  const signal = deadline(50, parent.signal);
  expect(signal.aborted).toBe(true);
  expect(signal.reason).toBe("cancelled");
});

test("deadline preserves native invalid-duration rejection", () => {
  expect(() => deadline(-1)).toThrow(TypeError);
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
