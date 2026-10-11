import { expect, test } from "bun:test";
import { AppError, errorFields } from "@server/common/platform/errors";

test("AppError preserves cause and exposes only its class and code", () => {
  const cause = new Error("private cause");
  const error = new AppError("JOB_FAILED", { cause });
  expect(error).toBeInstanceOf(Error);
  expect(error.cause).toBe(cause);
  expect(error.code).toBe("JOB_FAILED");
  expect(errorFields(error)).toEqual({
    errorClass: "AppError",
    code: "JOB_FAILED",
  });
  expect(Object.keys(errorFields(error))).toEqual(["errorClass", "code"]);
});

test("native error fields never include messages or stacks", () => {
  const error = new TypeError("private native message");
  expect(errorFields(error)).toEqual({ errorClass: "TypeError" });
  expect(JSON.stringify(errorFields(error))).not.toContain(error.message);
  expect(errorFields(new Error("private"))).toEqual({ errorClass: "Error" });
});

test("non-Error values cannot inject message code or class fields", () => {
  for (const value of [
    null,
    undefined,
    "private",
    123,
    { name: "Injected", message: "private", code: "FAKE" },
  ]) {
    expect(errorFields(value)).toEqual({ errorClass: "UnknownError" });
  }
});
