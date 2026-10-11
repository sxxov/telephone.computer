import { expect, test } from "bun:test";
import { type } from "arktype";
import { loadEnv } from "@server/common/platform/env";
import { AppError, errorFields } from "@server/common/platform/errors";

test("env loader returns parsed values and schema defaults", () => {
  const schema = type({
    PORT: "string.integer.parse",
    HOST: "string = '127.0.0.1'",
  });
  const env = loadEnv(schema, { PORT: "3000" });
  const port: number = env.PORT;
  expect(port).toBe(3000);
  expect(env.HOST).toBe("127.0.0.1");
});

test("env loader names sorted invalid keys without retaining secret values", () => {
  const secret = "private-secret-value";
  const schema = type({ Z_PORT: "string.integer.parse", API_TOKEN: "'valid'" });
  let failure: unknown;
  try {
    loadEnv(schema, { Z_PORT: "invalid", API_TOKEN: secret });
  } catch (error) {
    failure = error;
  }
  expect(failure).toBeInstanceOf(AppError);
  if (!(failure instanceof AppError)) throw new Error("Expected env error");
  expect(failure.code).toBe("env_invalid");
  expect(failure.message).toBe("env_invalid: API_TOKEN, Z_PORT");
  expect(failure.cause).toBeUndefined();
  expect(JSON.stringify(failure)).not.toContain(secret);
  expect(failure.stack).not.toContain(secret);
  expect(errorFields(failure)).toEqual({
    errorClass: "AppError",
    code: "env_invalid",
  });
});

test("env loader reports missing required keys", () => {
  expect(() => loadEnv(type({ REQUIRED: "string" }), {})).toThrow(
    "env_invalid: REQUIRED",
  );
});

test("env loader uses the process environment when source is absent", () => {
  const previous = process.env.ENV_TEST;
  process.env.ENV_TEST = "api";
  try {
    const schema = type({ ENV_TEST: "string" });
    expect(loadEnv(schema).ENV_TEST).toBe("api");
  } finally {
    if (previous === undefined) delete process.env.ENV_TEST;
    else process.env.ENV_TEST = previous;
  }
});

test("env loader validates and transforms its input once", () => {
  let calls = 0;
  const schema = type({ NAME: "string" }).pipe((value) => {
    calls++;
    return value.NAME.length;
  });
  expect(loadEnv(schema, { NAME: "api" })).toBe(3);
  expect(calls).toBe(1);
});
