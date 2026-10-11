import { migrateControlDb } from "@server/common/control-db/migrate";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { spawnApi } from "../../support/api-process";
import { makeControlDbFile } from "../../support/control-db-file";
import { makeControlDb } from "../../support/control-db-fixture";

test("actual API main starts both listeners and exits successfully on SIGTERM", async () => {
  const fixture = await makeControlDb();
  let process: ReturnType<typeof spawnApi> | undefined;
  try {
    await migrateControlDb(fixture.control.db);
    process = spawnApi(
      fileURLToPath(
        new URL("../../../packages/server/api/src/main.ts", import.meta.url),
      ),
      fixture.url,
    );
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
    if (process?.child.exitCode === null) process.child.kill("SIGKILL");
    try {
      await process?.exited;
    } finally {
      await fixture.cleanup();
    }
  }
});

test("real API readiness identifies an unavailable control database", async () => {
  const file = await makeControlDbFile();
  const process = spawnApi(
    fileURLToPath(new URL("../../support/api-harness.ts", import.meta.url)),
    file.url,
  );
  try {
    const ports = await process.ports;
    await process.child.stdin.write("release\n");
    const passing = await fetch(`http://127.0.0.1:${ports.private}/ready`);
    expect(passing.status).toBe(200);
    expect(await passing.json()).toEqual({ kind: "ready" });
    await process.child.stdin.write("close_control_db\n");
    await process.waitForEvent("api.control_db_closed");
    const failed = await fetch(`http://127.0.0.1:${ports.private}/ready`);
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({
      kind: "not_ready",
      checks: ["control_db"],
    });
    process.child.kill("SIGTERM");
    expect(await process.exited).toEqual({ code: 0, stderr: "" });
  } finally {
    if (process.child.exitCode === null) process.child.kill("SIGKILL");
    try {
      await process.exited;
    } finally {
      await file.cleanup();
    }
  }
});
