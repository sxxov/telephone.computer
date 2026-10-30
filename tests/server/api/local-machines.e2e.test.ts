import { workerMachineConfig } from "@server/api/adapters/worker-machine-config";
import { createLocalMachines } from "@server/api/adapters/local-machines";
import { createLogger } from "@server/common/platform/logger";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startEvidence } from "../../support/machine-evidence";
import { makeTempDir } from "../../support/tmp";

const worker = fileURLToPath(
  new URL("../../support/machine-worker.ts", import.meta.url),
);

async function makeLocal() {
  const root = await makeTempDir("telephone-computer-machines-");
  const evidence = startEvidence();
  const holdDir = join(root, "hold");
  mkdirSync(holdDir);
  const logger = createLogger({ service: "api", strict: true, sink: () => {} });
  const options = {
    root: join(root, "machines"),
    entrypoint: worker,
    env: { EVIDENCE_URL: evidence.url, HOLD_DIR: holdDir },
  };
  return {
    root,
    holdDir,
    evidence,
    // Two adapters on one root stand for two API replicas sharing the registry.
    replicas: [
      createLocalMachines(options, logger),
      createLocalMachines(options, logger),
    ] as const,
    signal: AbortSignal.timeout(20_000),
    cleanup: async () => {
      await evidence.cleanup();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function config(jobId: string) {
  return workerMachineConfig({
    image: "local",
    guest: { cpu_kind: "shared", cpus: 1, memory_mb: 1024 },
    port: 8080,
    env: {
      JOB_ID: jobId,
      JOB_CAPABILITY: `9999.${"f".repeat(64)}`,
      API_PRIVATE_URL: "http://127.0.0.1:8081",
    },
  });
}

test("an update kills the old boot, clears scratch and boots with only the machine environment", async () => {
  const local = await makeLocal();
  const [first, second] = local.replicas;
  try {
    const created = await first.create("pool-1", config("idle"), local.signal);
    expect(created).toMatchObject({
      name: "pool-1",
      state: "created",
      instanceId: null,
    });
    expect(local.evidence.reports).toEqual([]);
    writeFileSync(join(local.holdDir, "job-1"), "");
    const one = await first.update(created.id, config("job-1"), local.signal);
    await local.evidence.waitFor(
      (reports) => reports.some((report) => report.jobId === "job-1"),
      local.signal,
    );
    const two = await second.update(created.id, config("job-2"), local.signal);
    await first.waitFor(created.id, "stopped", local.signal, one.instanceId!);
    await second.waitFor(created.id, "started", local.signal, two.instanceId!);
    await second.waitFor(created.id, "stopped", local.signal, two.instanceId!);
    const boots = local.evidence.reports.filter(
      (report) => report.event === "booted",
    );
    expect(boots.map((boot) => [boot.jobId, boot.bootId, boot.marker])).toEqual(
      [
        ["job-1", one.instanceId!, null],
        ["job-2", two.instanceId!, null],
      ],
    );
    expect(one.instanceId).not.toBe(two.instanceId);
    for (const boot of boots)
      expect(boot.envKeys).toEqual([
        "API_PRIVATE_URL",
        "BOOT_ID",
        "EVIDENCE_URL",
        "HOLD_DIR",
        "HOST",
        "JOB_CAPABILITY",
        "JOB_ID",
        "PORT",
        "SCRATCH_DIR",
      ]);
    expect((await first.get(created.id, local.signal))?.state).toBe("stopped");
    expect(await first.list(local.signal)).toHaveLength(1);
    await first.destroy(created.id, local.signal);
    await second.destroy(created.id, local.signal);
    expect(await second.list(local.signal)).toEqual([]);
    expect((await second.get(created.id, local.signal))?.state).toBe(
      "destroyed",
    );
    const registry = new Database(
      join(local.root, "machines", "registry", "registry.sqlite"),
      {
        readonly: true,
      },
    );
    try {
      expect(
        registry
          .query("SELECT kind, boot_id FROM machine_events ORDER BY seq")
          .all(),
      ).toEqual([
        { kind: "created", boot_id: null },
        { kind: "booted", boot_id: one.instanceId },
        { kind: "stopped", boot_id: one.instanceId },
        { kind: "booted", boot_id: two.instanceId },
        { kind: "stopped", boot_id: two.instanceId },
        { kind: "destroyed", boot_id: two.instanceId },
      ]);
    } finally {
      registry.close();
    }
  } finally {
    await local.cleanup();
  }
}, 30_000);

test("waits and updates refuse machines that never booted or no longer exist", async () => {
  const local = await makeLocal();
  const [first] = local.replicas;
  try {
    const created = await first.create("pool-1", config("idle"), local.signal);
    await expect(
      first.waitFor(created.id, "started", local.signal),
    ).rejects.toMatchObject({ code: "local_machine_not_started" });
    await first.waitFor(created.id, "stopped", local.signal);
    await first.destroy(created.id, local.signal);
    await expect(
      first.update(created.id, config("job-1"), local.signal),
    ).rejects.toMatchObject({ code: "local_machine_not_found" });
    await expect(
      first.waitFor("missing", "started", local.signal),
    ).rejects.toMatchObject({ code: "local_machine_not_found" });
    expect(await first.get("missing", local.signal)).toBeNull();
  } finally {
    await local.cleanup();
  }
});
