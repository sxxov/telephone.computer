import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { IngestResource } from "@telephone/contracts/control";
import { parseLifecycleReply } from "./planned-local-upgrade-parent.js";
import {
  JsonLineFrameDecoder,
  encodeJsonLineFrame,
} from "./planned-local-upgrade-transport.js";

test("parses the JSONL start_old void reply without a result field", () => {
  const frame = encodeJsonLineFrame({
    kind: "start_old",
    requestId: "22222222222222222222222222222222",
    ok: true,
  });
  const replyText = new TextDecoder().decode(frame).trimEnd();
  expect(parseLifecycleReply(JSON.parse(replyText))).toEqual({
    kind: "start_old",
    requestId: "22222222222222222222222222222222",
    ok: true,
  });
  expect(() =>
    parseLifecycleReply({
      kind: "start_old",
      requestId: "22222222222222222222222222222222",
      ok: true,
      result: null,
    }),
  ).toThrow("Lifecycle start_old result is invalid");
});

test("actual lifecycle child correlates start failure and acknowledges clean stop over JSONL", async () => {
  const directory = realpathSync(
    mkdtempSync(join(tmpdir(), "planned-local-parent-")),
  );
  const workerResourcesRoot = join(directory, "worker-resources");
  const tlsCertPath = join(directory, "worker-cert.pem");
  const tlsKeyPath = join(directory, "worker-key.pem");
  writeFileSync(tlsCertPath, "unused synthetic certificate\n", {
    mode: 0o600,
  });
  writeFileSync(tlsKeyPath, "unused synthetic key\n", { mode: 0o600 });
  const sessionId = "1234567890abcdef1234567890abcdef";
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(
        new URL("./planned-local-upgrade-parent.ts", import.meta.url),
      ),
      "--planned-local-upgrade-parent",
      sessionId,
    ],
    { stdin: "pipe", stdout: "pipe", stderr: "pipe" },
  );
  const childStdin = child.stdin;
  const reader = child.stdout.getReader();
  const decoder = new JsonLineFrameDecoder();
  try {
    const readFrame = async (): Promise<unknown> => {
      while (true) {
        const { done, value } = await reader.read();
        if (done)
          throw new Error(
            `Lifecycle child closed before its reply (${await child.exited}): ${await new Response(child.stderr).text()}`,
          );
        let parsed: unknown;
        decoder.push(value, (frame: r<string>) => {
          parsed = JSON.parse(frame);
        });
        if (parsed !== undefined) return parsed;
      }
    };
    const writeFrame = async (frame: unknown): Promise<void> => {
      const bytes = encodeJsonLineFrame(frame);
      const written = await childStdin.write(bytes);
      if (written !== bytes.byteLength)
        throw new Error("Lifecycle test pipe accepted a partial frame");
      await childStdin.flush();
    };
    expect(await readFrame()).toEqual({ kind: "ready", sessionId });
    await writeFrame({
      kind: "initialize",
      requestId: "11111111111111111111111111111111",
      sessionId,
      config: {
        authorityId: "synthetic-authority",
        controlOrigin: "https://localhost:4443",
        credentialSecret: "synthetic-secret",
        oldWorkerOrigin: "not-a-valid-worker-origin",
        rootDirectory: workerResourcesRoot,
        tlsCertPath,
        tlsKeyPath,
      },
    });
    expect(await readFrame()).toEqual({
      kind: "initialize",
      requestId: "11111111111111111111111111111111",
      ok: true,
      result: { sessionId },
    });
    const resource = IngestResource.assert({
      slotId: "1234567890abcdef1234567890abcdef",
      workerId: "abcdef1234567890abcdef1234567890",
      machineId: "0123456789abcdef0123456789abcdef",
      volumeId: "fedcba9876543210fedcba9876543210",
      resourceGeneration: 1,
    });
    await writeFrame({
      kind: "start_old",
      requestId: "22222222222222222222222222222222",
      resource,
    });
    expect(await readFrame()).toEqual({
      kind: "start_old",
      requestId: "22222222222222222222222222222222",
      ok: false,
      error: "Lifecycle child operation failed",
    });
    await writeFrame({
      kind: "stop",
      requestId: "33333333333333333333333333333333",
      sessionId,
    });
    expect(await readFrame()).toEqual({
      kind: "stop",
      requestId: "33333333333333333333333333333333",
      ok: true,
      result: { workerRootAbsent: true },
    });
    expect(await child.exited).toBe(0);
  } finally {
    try {
      childStdin.end();
    } catch {
      // The child may have exited after a successful stop reply.
    }
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await child.exited;
    }
    reader.releaseLock();
    rmSync(directory, { recursive: true, force: true });
  }
});
