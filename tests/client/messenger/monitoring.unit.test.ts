import { afterEach, expect, test } from "bun:test";
import { env } from "./ui.support";

const { monitored, reportError, startMonitoring } =
  await import("../../../packages/client/messenger/src/lib/platform/monitoring");

// What the root layout asks of error reporting (C111). The SDK is a recording stand-in (`ui.support.ts`).

const DSN = "EXPO_PUBLIC_SENTRY_DSN_MESSENGER";
const global = globalThis as unknown as { __DEV__: boolean };

afterEach(() => {
  env.native.started.length = 0;
  env.native.reported.length = 0;
  delete process.env[DSN];
  global.__DEV__ = false;
});

test("without a DSN there is no init; with one, errors are reported from the build's environment", () => {
  global.__DEV__ = false;
  startMonitoring();
  expect(env.native.started).toEqual([]);
  process.env[DSN] = "";
  startMonitoring();
  expect(env.native.started).toEqual([]);
  process.env[DSN] = "https://key@example.invalid/1";
  startMonitoring();
  global.__DEV__ = true;
  startMonitoring();
  expect(
    env.native.started.map((options) => {
      const started = options as { dsn: string; environment: string };
      return [started.dsn, started.environment];
    }),
  ).toEqual([
    ["https://key@example.invalid/1", "production"],
    ["https://key@example.invalid/1", "development"],
  ]);
});

test("an error the app survived goes to the reporter, and the root comes back wrapped", () => {
  const failure = new Error("font_missing");
  reportError(failure);
  expect(env.native.reported).toEqual([failure]);
  const root = () => null;
  expect(monitored(root)).toBe(root as never);
});
