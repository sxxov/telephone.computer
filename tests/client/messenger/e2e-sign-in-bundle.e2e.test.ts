import { expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTempDir } from "../../support/tmp";

// The e2e sign-in (UI-10) takes an identity token from a local stack instead of the provider's prompt, so a
// release build must not contain it. This bundles the app the way a release build does (Metro, `--dev false`)
// and looks for the module's strings: absent unless the build sets EXPO_PUBLIC_E2E_SIGN_IN=1.

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);
// Strings only that module holds, so they survive minification.
const MARKERS = ["sign-in-token", "The e2e sign-in stack"];

/** The release JS bundle of the app with `flags` in the environment, in a cold Metro cache. */
async function bundle(flags: r<Record<string, string>>): Promise<string> {
  const node = Bun.which("node");
  if (node === null) throw new Error("Metro needs node on PATH");
  // A private TMPDIR is Metro's cache: its transform cache does not see EXPO_PUBLIC_* values change.
  const work = await makeTempDir("telephone-computer-bundle-");
  const output = join(work, "index.android.bundle");
  try {
    const env: Record<string, string> = { ...process.env } as Record<
      string,
      string
    >;
    for (const key of Object.keys(env))
      if (key.startsWith("EXPO_PUBLIC_E2E")) delete env[key];
    const run = Bun.spawnSync(
      [
        node,
        "node_modules/expo/bin/cli",
        "export:embed",
        "--platform",
        "android",
        "--dev",
        "false",
        "--entry-file",
        "node_modules/expo-router/entry.js",
        "--bundle-output",
        output,
      ],
      {
        cwd: messenger,
        env: {
          ...env,
          ...flags,
          TMPDIR: work,
          CI: "1",
          // Release builds bundle for production; the test runner's "test" selects Jest's router setup instead.
          NODE_ENV: "production",
          EXPO_PUBLIC_CONTROL_URL: "http://127.0.0.1:8787",
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    if (run.exitCode !== 0)
      throw new Error(`Metro failed: ${run.stderr.toString()}`);
    return readFileSync(output, "utf8");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// spawns Metro twice (about 8 s each); Bun's 5 s default is not part of the behaviour under test
test("a build without the flag leaves the e2e sign-in out of its bundle, and one with it carries the module", async () => {
  const release = await bundle({});
  const off = await bundle({ EXPO_PUBLIC_E2E_SIGN_IN: "0" });
  const e2e = await bundle({
    EXPO_PUBLIC_E2E_SIGN_IN: "1",
    EXPO_PUBLIC_E2E_SIGN_IN_URL: "http://127.0.0.1:8789",
  });
  // Compared as booleans: a failing `toContain` would print a 6 MB bundle.
  for (const marker of MARKERS) {
    expect(release.includes(marker)).toBe(false);
    expect(off.includes(marker)).toBe(false);
    // The check can fail: with the flag the same strings are there.
    expect(e2e.includes(marker)).toBe(true);
  }
  // The sign-in screen is in every build.
  expect(release.includes("Continue with Google")).toBe(true);
}, 180_000);
