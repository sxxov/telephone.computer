import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { spawnApi } from "../support/api-process";

test("actual API main starts both listeners and exits successfully on SIGTERM", async () => {
  const process = spawnApi(
    fileURLToPath(new URL("../../apps/api/src/main.ts", import.meta.url)),
  );
  try {
    const ports = await process.ports;
    expect(ports.public).toBeGreaterThan(0);
    expect(ports.private).toBeGreaterThan(0);
    expect(ports.public).not.toBe(ports.private);
    const health = await fetch(`http://127.0.0.1:${ports.public}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ kind: "healthy" });
    const ready = await fetch(`http://127.0.0.1:${ports.private}/ready`);
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ kind: "ready" });
    expect(
      (await fetch(`http://127.0.0.1:${ports.public}/metrics`)).status,
    ).toBe(404);
    const metrics = await fetch(`http://127.0.0.1:${ports.private}/metrics`);
    expect(metrics.status).toBe(200);
    expect(await metrics.text()).toContain("http_requests_total");
    process.child.kill("SIGTERM");
    expect(await process.exited).toEqual({ code: 0, stderr: "" });
  } finally {
    if (process.child.exitCode === null) process.child.kill("SIGKILL");
    await process.exited;
  }
});
