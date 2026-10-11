import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { spawnApi } from "../support/api-process";

test("SIGTERM drains an in-flight readiness request before the harness exits", async () => {
  const process = spawnApi(
    fileURLToPath(new URL("../support/api-harness.ts", import.meta.url)),
  );
  try {
    const ports = await process.ports;
    const request = fetch(`http://127.0.0.1:${ports.private}/ready`);
    await process.waitForEvent("api.ready_started");
    process.child.kill("SIGTERM");
    await process.waitForEvent("api.shutdown_started");
    await process.child.stdin.write("release\n");
    const response = await request;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ kind: "ready" });
    expect(await process.exited).toEqual({ code: 0, stderr: "" });
    await expect(
      fetch(`http://127.0.0.1:${ports.public}/health`),
    ).rejects.toThrow();
    await expect(
      fetch(`http://127.0.0.1:${ports.private}/ready`),
    ).rejects.toThrow();
  } finally {
    if (process.child.exitCode === null) process.child.kill("SIGKILL");
    await process.exited;
  }
});
