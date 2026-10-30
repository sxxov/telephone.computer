import { createFlyMachines } from "@server/api/adapters/fly-machines";
import { workerMachineConfig } from "@server/api/adapters/worker-machine-config";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { createManualClock } from "../../support/clock";
import { makeFakeMachinesApi } from "../../support/fly-machines-fake";

const TOKEN = "fly-test-token-never-logged";

function makeAdapter() {
  const fake = makeFakeMachinesApi();
  const lines: string[] = [];
  const logger = createLogger({
    service: "api",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
    },
  });
  const machines = createFlyMachines(
    fake.url,
    { app: "tc-worker", token: TOKEN },
    fetch,
    createManualClock(1000),
    {
      requestTimeoutMs: 2000,
      leaseTtlSeconds: 30,
      waitSeconds: 1,
      retryAttempts: 3,
      retryBaseMs: 1,
      retryMaxMs: 2,
    },
    logger,
  );
  return { fake, machines, lines, signal: AbortSignal.timeout(10_000) };
}

function config(env: r<Record<string, string>>) {
  return workerMachineConfig({
    image: `registry.fly.io/tc-worker@sha256:${"a".repeat(64)}`,
    guest: { cpu_kind: "shared", cpus: 1, memory_mb: 1024 },
    port: 8080,
    env,
  });
}

const jobEnv = {
  JOB_ID: "job-1",
  JOB_CAPABILITY: `9999.${"f".repeat(64)}`,
  API_PRIVATE_URL: "http://api.internal:8081",
};
const pinned = {
  image: `registry.fly.io/tc-worker@sha256:${"a".repeat(64)}`,
  restart: { policy: "no" },
  auto_destroy: false,
  guest: {
    cpu_kind: "shared",
    cpus: 1,
    memory_mb: 1024,
    persist_rootfs: "never",
  },
  mounts: [],
  services: [
    {
      protocol: "tcp",
      internal_port: 8080,
      autostart: false,
      autostop: "off",
      ports: [
        { port: 80, handlers: ["http"] },
        { port: 443, handlers: ["tls", "http"] },
      ],
    },
  ],
};

test("create, recreate, wait, list and destroy send pinned, volume-free configs under a lease", async () => {
  const { fake, machines, lines, signal } = makeAdapter();
  try {
    const created = await machines.create("pool-1", config({}), signal);
    expect(created).toMatchObject({ name: "pool-1", state: "created" });
    const updated = await machines.update(created.id, config(jobEnv), signal);
    expect(updated.instanceId).not.toBe(created.instanceId);
    // The machine was never started, so only the start after the update boots it, and only once the
    // replacement has settled: a start sent while it is replaced is refused.
    await machines.waitFor(created.id, "started", signal, updated.instanceId!);
    const started = { ...updated, state: "started" };
    expect(await machines.get(created.id, signal)).toEqual(started);
    expect(await machines.get("e2missing", signal)).toBeNull();
    expect(await machines.list(signal)).toEqual([started]);
    await machines.destroy(created.id, signal);
    await machines.destroy(created.id, signal);
    expect(await machines.list(signal)).toEqual([]);

    const requests = fake.api.requests;
    expect(requests.map((request) => request.operation)).toEqual([
      "create",
      "lease",
      "update",
      "wait",
      "start",
      "lease_release",
      "wait",
      "get",
      "get",
      "list",
      "destroy",
      "destroy",
      "list",
    ]);
    for (const request of requests) {
      expect(request.authorization).toBe(`Bearer ${TOKEN}`);
      expect(request.path.startsWith("/v1/apps/tc-worker/machines")).toBe(true);
    }
    expect(requests[0]!.body).toEqual({
      name: "pool-1",
      skip_launch: true,
      config: { ...pinned, env: {} },
    });
    expect(requests[1]!.body).toEqual({
      ttl: 30,
      description: "machine manager recreate",
    });
    const nonce = requests[2]!.nonce;
    expect(nonce).toStartWith("nonce-");
    expect(requests[2]!.body).toEqual({
      skip_launch: true,
      config: { ...pinned, env: jobEnv },
    });
    expect(requests[3]!.query).toEqual({
      state: "stopped",
      timeout: "1",
      instance_id: updated.instanceId!,
    });
    expect(requests[4]!.path).toBe(
      `/v1/apps/tc-worker/machines/${created.id}/start`,
    );
    expect(requests[4]!.nonce).toBe(nonce);
    expect(requests[5]!.nonce).toBe(nonce);
    expect(requests[6]!.query).toEqual({
      state: "started",
      timeout: "1",
      instance_id: updated.instanceId!,
    });
    expect(requests[10]!.query).toEqual({ force: "true" });
    expect(fake.api.leases.size).toBe(0);
    expect(lines.join("")).not.toContain(TOKEN);
    expect(lines.join("")).toContain('"event":"fly.machines"');
  } finally {
    await fake.cleanup();
  }
});

test("idempotent calls retry overload; create, update and refusals do not retry", async () => {
  const { fake, machines, lines, signal } = makeAdapter();
  try {
    fake.fail("create", 503);
    await expect(
      machines.create("pool-1", config({}), signal),
    ).rejects.toMatchObject({
      code: "fly_machines_unavailable",
    });
    const created = await machines.create("pool-2", config({}), signal);
    fake.fail("get", 503);
    fake.fail("get", 429);
    expect((await machines.get(created.id, signal))?.id).toBe(created.id);
    fake.fail("list", 401);
    await expect(machines.list(signal)).rejects.toMatchObject({
      code: "fly_machines_unauthorized",
    });
    fake.fail("destroy", 422);
    await expect(machines.destroy(created.id, signal)).rejects.toMatchObject({
      code: "fly_machines_rejected",
    });
    fake.fail("get", 200, "not json");
    await expect(machines.get(created.id, signal)).rejects.toMatchObject({
      code: "fly_machines_invalid_response",
    });
    fake.fail("list", 200, JSON.stringify({ machines: [] }));
    await expect(machines.list(signal)).rejects.toMatchObject({
      code: "fly_machines_invalid_response",
    });
    expect(fake.api.requests.map((request) => request.operation)).toEqual([
      "create",
      "create",
      "get",
      "get",
      "get",
      "list",
      "destroy",
      "get",
      "list",
    ]);
    expect(lines.join("")).toContain('"event":"fly.machines_failed"');
    expect(lines.join("")).not.toContain(TOKEN);
  } finally {
    await fake.cleanup();
  }
});

test("a held lease refuses the recreate and a failed update or start still releases its lease", async () => {
  const { fake, machines, signal } = makeAdapter();
  try {
    const created = await machines.create("pool-1", config({}), signal);
    fake.api.leases.set(created.id, "someone-else");
    await expect(
      machines.update(created.id, config(jobEnv), signal),
    ).rejects.toMatchObject({ code: "fly_machine_conflict" });
    expect(
      fake.api.requests.some((request) => request.operation === "update"),
    ).toBe(false);
    fake.api.leases.clear();
    fake.fail("update", 500);
    await expect(
      machines.update(created.id, config(jobEnv), signal),
    ).rejects.toMatchObject({ code: "fly_machines_unavailable" });
    fake.fail("start", 500);
    await expect(
      machines.update(created.id, config(jobEnv), signal),
    ).rejects.toMatchObject({ code: "fly_machines_unavailable" });
    expect(fake.api.requests.map((request) => request.operation)).toEqual([
      "create",
      "lease",
      "lease",
      "update",
      "lease_release",
      "lease",
      "update",
      "wait",
      "start",
      "lease_release",
    ]);
    expect(fake.api.leases.size).toBe(0);
    await expect(
      machines.update("e2missing", config(jobEnv), signal),
    ).rejects.toMatchObject({ code: "fly_machine_not_found" });
  } finally {
    await fake.cleanup();
  }
});

test("a wait that times out on the server is asked again until the machine reaches the state", async () => {
  const { fake, machines, signal } = makeAdapter();
  try {
    const created = await machines.create("pool-1", config({}), signal);
    fake.api.machines.get(created.id)!.state = "stopped";
    fake.fail("wait", 408);
    fake.fail("wait", 408);
    await machines.waitFor(created.id, "stopped", signal, "01Jversion");
    const waits = fake.api.requests.filter(
      (request) => request.operation === "wait",
    );
    expect(waits).toHaveLength(3);
    for (const wait of waits)
      expect(wait.query).toEqual({
        state: "stopped",
        timeout: "1",
        instance_id: "01Jversion",
      });
    const aborted = new AbortController();
    aborted.abort(new Error("stop waiting"));
    await expect(
      machines.waitFor(created.id, "started", aborted.signal),
    ).rejects.toThrow();
  } finally {
    await fake.cleanup();
  }
});
