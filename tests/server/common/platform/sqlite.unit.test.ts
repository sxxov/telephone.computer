import { expect, test } from "bun:test";
import { createLogger } from "@server/common/platform/logger";
import { AppError } from "@server/common/platform/errors";
import { isBusy, writeWithRecovery } from "@server/common/platform/sqlite";

test("isBusy recognizes structural SQLite and MVCC contention", () => {
  for (const error of [
    { code: "SQLITE_BUSY" },
    { code: "SQLITE_BUSY_SNAPSHOT" },
    { code: "SQLITE_BUSY_RECOVERY" },
    { code: "SQLITE_BUSY_TIMEOUT" },
    { code: "Busy" },
    { name: "BusySnapshot" },
    { message: "transaction conflict" },
    { message: "CONFLICT while committing" },
  ])
    expect(isBusy(error)).toBe(true);
  for (const error of [
    null,
    undefined,
    "SQLITE_BUSY",
    { code: "SQLITE_CONSTRAINT" },
    { message: "unrelated error" },
    { message: "conflicting instructions" },
  ])
    expect(isBusy(error)).toBe(false);
});

test("writeWithRecovery returns success without recovery or retry", async () => {
  let recoveries = 0;
  let sleeps = 0;
  const value = await writeWithRecovery(async () => 42, {
    signal: new AbortController().signal,
    recover: async () => {
      recoveries++;
    },
    sleep: async () => {
      sleeps++;
    },
  });
  expect(value).toBe(42);
  expect(recoveries).toBe(0);
  expect(sleeps).toBe(0);
});

test("writeWithRecovery recovers before the retried write and logs safe metadata", async () => {
  const lines: string[] = [];
  const logger = createLogger({
    service: "test",
    sink: (line) => {
      lines.push(line);
    },
    strict: true,
  });
  const failure = Object.assign(new Error("private write contents"), {
    code: "SQLITE_BUSY",
  });
  let calls = 0;
  let recovered = false;
  const result = await writeWithRecovery(
    async () => {
      if (++calls === 1) throw failure;
      expect(recovered).toBe(true);
      return "committed";
    },
    {
      recover: async () => {
        recovered = true;
      },
      signal: new AbortController().signal,
      logger,
      random: () => 0,
      sleep: async () => {},
    },
  );
  expect(result).toBe("committed");
  expect(calls).toBe(2);
  expect(lines.map((line) => JSON.parse(line))).toEqual([
    {
      level: "warn",
      service: "test",
      event: "sqlite.write_retry",
      attempt: 2,
      code: "SQLITE_BUSY",
    },
  ]);
  expect(lines.join("")).not.toContain("private");
});

test("logical CAS conflicts retry without recovering live handles", async () => {
  const lines: string[] = [];
  const logger = createLogger({
    service: "test",
    strict: true,
    sink: (line) => {
      lines.push(line);
    },
  });
  let attempts = 0;
  let recoveries = 0;
  const value = await writeWithRecovery(
    async () => {
      if (++attempts === 1) throw new AppError("conflict", {});
      return "committed";
    },
    {
      signal: new AbortController().signal,
      recover: async () => {
        recoveries++;
      },
      logger,
      attempts: 2,
      random: () => 0,
      sleep: async () => {},
    },
  );
  expect(value).toBe("committed");
  expect(attempts).toBe(2);
  expect(recoveries).toBe(0);
  expect(lines.map((line) => JSON.parse(line))).toEqual([
    {
      level: "warn",
      service: "test",
      event: "sqlite.write_retry",
      attempt: 2,
      code: "conflict",
    },
  ]);
});

test("writeWithRecovery forwards default bounded full-jitter policy", async () => {
  const delays: number[] = [];
  const failure = Object.assign(new Error("busy"), { code: "SQLITE_BUSY" });
  let calls = 0;
  let recoveries = 0;
  await writeWithRecovery(
    async () => {
      if (++calls < 8) throw failure;
    },
    {
      recover: async () => {
        recoveries++;
      },
      signal: new AbortController().signal,
      logger: { warn: () => {} },
      random: () => 0.5,
      sleep: async (ms) => {
        delays.push(ms);
      },
    },
  );
  expect(calls).toBe(8);
  expect(recoveries).toBe(7);
  expect(delays).toEqual([2.5, 5, 10, 20, 40, 80, 125]);
});

test("writeWithRecovery exhausts overrides without recovering after the final failure", async () => {
  const first = Object.assign(new Error("first"), { name: "Busy" });
  const last = Object.assign(new Error("last"), { name: "BusySnapshot" });
  let calls = 0;
  let recoveries = 0;
  const delays: number[] = [];
  await expect(
    writeWithRecovery(
      async () => {
        if (++calls === 1) throw first;
        throw last;
      },
      {
        recover: async () => {
          recoveries++;
        },
        signal: new AbortController().signal,
        logger: { warn: () => {} },
        attempts: 2,
        baseMs: 12,
        maxMs: 20,
        random: () => 0.5,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
    ),
  ).rejects.toBe(last);
  expect(calls).toBe(2);
  expect(recoveries).toBe(1);
  expect(delays).toEqual([6]);
});

test("writeWithRecovery preserves unknown failures and their original causes", async () => {
  const cause = new Error("private nested cause");
  const failure = new TypeError("private failure", { cause });
  let recoveries = 0;
  await expect(
    writeWithRecovery(
      async () => {
        throw failure;
      },
      {
        recover: async () => {
          recoveries++;
        },
        signal: new AbortController().signal,
        sleep: async () => {
          throw new Error("Unexpected retry");
        },
      },
    ),
  ).rejects.toBe(failure);
  expect(failure.cause).toBe(cause);
  expect(recoveries).toBe(0);
});

test("writeWithRecovery does not recover when cancellation stops the retry delay", async () => {
  const controller = new AbortController();
  const reason = new Error("cancelled");
  const busy = Object.assign(new Error("busy"), { code: "SQLITE_BUSY" });
  let recoveries = 0;
  await expect(
    writeWithRecovery(
      async () => {
        throw busy;
      },
      {
        recover: async () => {
          recoveries++;
        },
        signal: controller.signal,
        random: () => 0,
        sleep: async (_ms, signal) => {
          controller.abort(reason);
          signal.throwIfAborted();
        },
      },
    ),
  ).rejects.toBe(reason);
  expect(recoveries).toBe(0);
});

test("writeWithRecovery propagates recovery failure without another write", async () => {
  const failure = new Error("reconnect failed");
  const busy = Object.assign(new Error("busy"), { code: "SQLITE_BUSY" });
  let calls = 0;
  await expect(
    writeWithRecovery(
      async () => {
        calls++;
        throw busy;
      },
      {
        recover: async () => {
          throw failure;
        },
        signal: new AbortController().signal,
        random: () => 0,
        sleep: async () => {},
      },
    ),
  ).rejects.toBe(failure);
  expect(calls).toBe(1);
});
