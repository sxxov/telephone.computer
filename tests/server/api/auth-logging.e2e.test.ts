import { type } from "arktype";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const Log = type({
  "+": "reject",
  level: "'debug' | 'info' | 'warn' | 'error'",
  service: "string",
  event: "string",
  "code?": "string",
  "errorClass?": "string",
  "kind?": "string",
  "status?": "number",
  "bytes?": "number",
  "count?": "number",
});

test("unexpected auth errors return empty 500 and never print credentials to either child stream", async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(
        new URL("../../support/auth-logging-child.ts", import.meta.url),
      ),
    ],
    {
      cwd: fileURLToPath(new URL("../../../", import.meta.url)),
      env: { NODE_ENV: "test" },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  try {
    const [exit, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    expect(exit).toBe(0);
    expect(stdout).not.toContain("seeded-auth-credential-marker");
    expect(stderr).not.toContain("seeded-auth-credential-marker");
    expect(stderr).toBe("");
    const logs = stdout
      .trim()
      .split("\n")
      .map((line) => Log.assert(JSON.parse(line)));
    expect(
      logs.some(
        (log) =>
          log.event === "auth.library" &&
          log.code === "library_error" &&
          log.errorClass === "Error",
      ),
    ).toBe(true);
    expect(logs.find((log) => log.kind === "unexpected")).toMatchObject({
      status: 500,
      bytes: 0,
    });
    expect(logs.find((log) => log.kind === "expected")).toMatchObject({
      status: 400,
    });
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    await child.exited;
  }
});
