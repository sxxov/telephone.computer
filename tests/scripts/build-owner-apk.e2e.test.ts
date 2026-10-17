import { afterAll, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTempDir } from "../support/tmp";

// The owner APK build script's arguments (scripts/build-owner-apk.sh), through `--print-config`, which checks the
// arguments and inputs, prints the app's resolved settings and stops before any build step.

const script = fileURLToPath(
  new URL("../../scripts/build-owner-apk.sh", import.meta.url),
);
const WEB_CLIENT_ID = "web-client-id.apps.example.test";
const IOS_CLIENT_ID = "ios-client-id.apps.example.test";
const STAGING_CONTROL = "https://telephone-computer-staging-api.fly.dev";
const STAGING_RELAY = "https://telephone-computer-staging-relay.fly.dev";

const directory = await makeTempDir("build-owner-apk-");
afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});
const envFile = join(directory, ".env");
const secretsDir = join(directory, "secrets");
writeFileSync(
  envFile,
  `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=${WEB_CLIENT_ID}\nEXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID=${IOS_CLIENT_ID}\n`,
);
mkdirSync(secretsDir);
writeFileSync(join(secretsDir, "google-services.json"), "{}");

async function build(
  args: readonly string[],
  env: Record<string, string> = {},
) {
  const child = Bun.spawn(["bash", script, ...args], {
    env: { PATH: process.env.PATH ?? "", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

const inputs = ["--env-file", envFile, "--secrets-dir", secretsDir];

/** The printed `KEY=value` lines. */
function config(stdout: string): Record<string, string> {
  return Object.fromEntries(
    stdout
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => [
        line.slice(0, line.indexOf("=")),
        line.slice(line.indexOf("=") + 1),
      ]),
  );
}

test("the origins default to loopback, for the local owner run behind adb reverse", async () => {
  const { stdout, exitCode } = await build([...inputs, "--print-config"]);
  expect(exitCode).toBe(0);
  expect(config(stdout)).toMatchObject({
    EXPO_PUBLIC_CONTROL_URL: "http://127.0.0.1:8787",
    EXPO_PUBLIC_RELAY_URL: "http://127.0.0.1:8790",
    EXPO_PUBLIC_PILOT_GRANTS: "1",
  });
});

test("the staging origins are exported as given, without a trailing slash", async () => {
  const { stdout, exitCode } = await build([
    ...inputs,
    "--print-config",
    "--control-url",
    STAGING_CONTROL,
    "--relay-url",
    `${STAGING_RELAY}/`,
  ]);
  expect(exitCode).toBe(0);
  expect(config(stdout)).toMatchObject({
    EXPO_PUBLIC_CONTROL_URL: STAGING_CONTROL,
    EXPO_PUBLIC_RELAY_URL: STAGING_RELAY,
    EXPO_PUBLIC_PILOT_GRANTS: "1",
  });
});

test("each origin can be set alone, and http is accepted on this machine only", async () => {
  const { stdout, exitCode } = await build([
    ...inputs,
    "--print-config",
    "--relay-url",
    "http://localhost:9090",
  ]);
  expect(exitCode).toBe(0);
  expect(config(stdout)).toMatchObject({
    EXPO_PUBLIC_CONTROL_URL: "http://127.0.0.1:8787",
    EXPO_PUBLIC_RELAY_URL: "http://localhost:9090",
  });
});

test.each([
  ["--control-url", "http://telephone-computer-staging-api.fly.dev"],
  ["--control-url", `${STAGING_CONTROL}/v2`],
  ["--control-url", `${STAGING_CONTROL}?a=1`],
  ["--control-url", "https://user:pass@telephone-computer-staging-api.fly.dev"],
  ["--control-url", "ftp://telephone-computer-staging-api.fly.dev"],
  ["--control-url", "telephone-computer-staging-api.fly.dev"],
  ["--control-url", ""],
  ["--relay-url", "http://192.168.1.10:8790"],
  ["--relay-url", `${STAGING_RELAY}/relay`],
])("%s %p is refused before anything runs", async (flag, value) => {
  const { stdout, stderr, exitCode } = await build([
    ...inputs,
    "--print-config",
    flag,
    value,
  ]);
  expect(exitCode).toBe(2);
  expect(stdout).toBe("");
  expect(stderr).toContain(`${flag} must be an https origin`);
  // The value is checked, not echoed back.
  if (value !== "") expect(stderr).not.toContain(value);
});

test("the sign-in override and the Sentry key never reach the build, and the client ids are not printed", async () => {
  const { stdout, stderr, exitCode } = await build(
    [...inputs, "--print-config"],
    {
      EXPO_PUBLIC_E2E_SIGN_IN: "1",
      EXPO_PUBLIC_SENTRY_DSN_MESSENGER: "https://key@sentry.example.test/1",
    },
  );
  expect(exitCode).toBe(0);
  expect(config(stdout)).toMatchObject({
    EXPO_PUBLIC_E2E_SIGN_IN: "",
    EXPO_PUBLIC_SENTRY_DSN_MESSENGER: "",
  });
  for (const secret of [WEB_CLIENT_ID, IOS_CLIENT_ID, "sentry.example.test"])
    expect(stdout + stderr).not.toContain(secret);
});

test("a build still needs --out, and the inputs are checked in print mode too", async () => {
  expect((await build(inputs)).exitCode).toBe(2);
  const noInputs = await build([
    "--env-file",
    join(directory, "missing.env"),
    "--secrets-dir",
    secretsDir,
    "--print-config",
  ]);
  expect(noInputs.exitCode).toBe(2);
  expect(noInputs.stderr).toContain("no such env file");
});
