import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  directories.length = 0;
});

test("built backend serves health and rejects unknown paths", async () => {
  const directory = await makeTempDir("telephone-control-smoke-");
  directories.push(directory);
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      resolve(root, ".build/backend/index.js"),
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        PORT: "0",
        CONTROL_DATABASE_URL: `file:${join(directory, "control.db")}`,
        CONTROL_DATABASE_AUTH_TOKEN: "",
        AUTH_BASE_URL: "http://localhost:8080",
        AUTH_SECRET: "smoke-secret-with-at-least-32-characters",
        INGEST_RPC_SECRET:
          "smoke-ingest-rpc-secret-with-at-least-32-characters",
        TURSO_ORGANIZATION: "synthetic-organization",
        TURSO_GROUP: "synthetic-group",
        TURSO_GROUP_API_TOKEN: "synthetic-provider-token",
        SMTP_HOST: "127.0.0.1",
        SMTP_PORT: "65534",
        SMTP_TLS_MODE: "starttls",
        SMTP_USER: "smoke-user",
        SMTP_PASSWORD: "smoke-password",
        AUTH_EMAIL_FROM: "smoke@example.test",
      },
      stdout: "pipe",
      stderr: "inherit",
    },
  );

  try {
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    let output = "";
    let startupLine: string | undefined;

    while (startupLine === undefined) {
      const { done, value } = await reader.read();
      output += decoder.decode(value, { stream: !done });
      startupLine = output.split(/\r?\n/, 1)[0];
      if (done) break;
      if (!output.includes("\n")) startupLine = undefined;
    }

    const match = startupLine?.match(/^LISTENING (https?:\/\/\S+)$/);
    expect(match).not.toBeNull();
    if (match === null || match === undefined) {
      throw new Error(`Backend exited without a valid startup line: ${output}`);
    }

    const baseUrl = match[1];
    const health = await fetch(new URL("/health", baseUrl));
    expect(health.status).toBe(200);
    expect(await health.text()).toBe("ok");

    const missing = await fetch(new URL("/unknown", baseUrl));
    expect(missing.status).toBe(404);
    const unauthenticated = await fetch(new URL("/v1/me", baseUrl));
    expect(unauthenticated.status).toBe(401);
  } finally {
    child.kill();
    await child.exited;
  }
});
