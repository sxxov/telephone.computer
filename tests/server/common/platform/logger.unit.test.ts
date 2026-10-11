import { expect, spyOn, test } from "bun:test";
import { createLogger } from "@server/common/platform/logger";

test("logger writes one JSON line per level with allowlisted scalar fields", () => {
  const lines: string[] = [];
  const logger = createLogger({
    service: "api",
    sink: (line: string) => {
      lines.push(line);
    },
    strict: true,
  });
  for (const level of ["debug", "info", "warn", "error"] as const) {
    logger[level]("job.finished", {
      requestId: "request-1",
      durationMs: 1.5,
      state: true,
    });
  }
  expect(lines).toHaveLength(4);
  expect(
    lines.every(
      (line: string) => line.endsWith("\n") && line.split("\n").length === 2,
    ),
  ).toBe(true);
  expect(JSON.parse(lines[3]!)).toEqual({
    level: "error",
    service: "api",
    event: "job.finished",
    requestId: "request-1",
    durationMs: 1.5,
    state: true,
  });
  logger.info("job.finished", { count: NaN, bytes: Infinity });
  expect(JSON.parse(lines[4]!)).toEqual({
    level: "info",
    service: "api",
    event: "job.finished",
    count: null,
    bytes: null,
  });
});

test("logger accepts every declared allowlisted field", () => {
  const fields = {
    requestId: "r",
    jobId: "j",
    tenantId: "t",
    groupId: "g",
    deviceId: "d",
    machineId: "m",
    kind: "ready",
    state: "done",
    code: "OK",
    errorClass: "TypeError",
    attempt: 1,
    count: 2,
    bytes: 3,
    durationMs: 4,
    status: 200,
    method: "GET",
    route: "/v2/jobs",
    model: "gpt-6-luna",
    task: "extract",
    tokensIn: 5,
    tokensOut: 6,
    costMicros: 7,
    schemaVersion: 1,
    port: 443,
  };
  let line = "";
  createLogger({
    service: "worker",
    sink: (value: string) => {
      line = value;
    },
    strict: true,
  }).info("worker.completed", fields);
  expect(JSON.parse(line)).toEqual({
    level: "info",
    service: "worker",
    event: "worker.completed",
    ...fields,
  });
});

test("logger rejects invalid events and services without emitting data", () => {
  const lines: string[] = [];
  const logger = createLogger({
    service: "api",
    sink: (line: string) => {
      lines.push(line);
    },
    strict: false,
  });
  for (const event of [
    "job",
    "Job.done",
    "job.done-now",
    "job..done",
    "job.done\n",
  ]) {
    expect(() => logger.info(event, {})).toThrow(TypeError);
  }
  expect(() => createLogger({ service: "raw content" })).toThrow(TypeError);
  expect(lines).toEqual([]);
});

test("strict logger rejects unknown fields and invalid values", () => {
  const lines: string[] = [];
  const logger = createLogger({
    service: "api",
    sink: (line: string) => {
      lines.push(line);
    },
    strict: true,
  });
  for (const fields of [
    { content: "private" },
    { state: "raw content" },
    { state: "ready\n" },
    { kind: "" },
    { code: "x".repeat(129) },
    { count: null },
    { bytes: {} },
  ]) {
    expect(() => logger.error("job.failed", fields)).toThrow(
      "Invalid log field",
    );
  }
  expect(lines).toEqual([]);
});

test("permissive logger drops invalid fields and reports their count", () => {
  let line = "";
  const fields = {
    jobId: "job-1",
    message: "private",
    state: "raw content",
    count: 2,
  };
  createLogger({
    service: "api",
    sink: (value: string) => {
      line = value;
    },
    strict: false,
  }).warn("job.failed", fields);
  expect(JSON.parse(line)).toEqual({
    level: "warn",
    service: "api",
    event: "job.failed",
    jobId: "job-1",
    count: 2,
    droppedFields: 2,
  });
  expect(fields).toEqual({
    jobId: "job-1",
    message: "private",
    state: "raw content",
    count: 2,
  });
});

test("logger defaults to strict mode in tests and a JSON line on stdout", () => {
  const output = spyOn(process.stdout, "write").mockImplementation(() => true);
  try {
    const logger = createLogger({ service: "api" });
    expect(() => logger.info("job.done", { message: "private" })).toThrow(
      TypeError,
    );
    logger.info("job.done", {});
    expect(output).toHaveBeenCalledWith(
      '{"level":"info","service":"api","event":"job.done"}\n',
    );
  } finally {
    output.mockRestore();
  }
});
