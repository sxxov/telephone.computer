import { createMachineQueries } from "@server/common/control-db/queries/machines";
import { createCapability } from "@server/common/jobs/capability";
import { expect, test } from "bun:test";
import {
  CAPABILITY_SECRET,
  TEST_ORDER,
  makeMachineManagerFixture,
} from "../../support/machine-manager-fixture";

type Fixture = Awaited<ReturnType<typeof makeMachineManagerFixture>>;
type Handles = {
  readonly control: Fixture["control"];
  readonly jobs: Fixture["jobs"];
  readonly signal: AbortSignal;
};

async function enqueueWindow({ jobs, signal }: Handles, index: number) {
  const result = await jobs.enqueue(
    {
      kind: "window",
      idempotencyKey: `window-${index}`,
      priority: 1,
      payload: {
        tenantId: `tenant-${index}`,
        chatKey: String(index % 10).repeat(64),
        fromSeq: 0,
        throughSeq: 1,
        messageCount: 2,
        digest: "d".repeat(64),
        uploadLockGeneration: 1,
      },
    },
    signal,
  );
  if (result.kind === "capacity_exhausted") throw new Error("Queue full");
  return result.jobId;
}

async function rows({ control }: Handles) {
  return control.db
    .selectFrom("worker_machines")
    .select(["machine_id", "state", "job_id", "destroyed_at"])
    .orderBy("created_at")
    .orderBy("machine_id")
    .execute();
}

async function finish({ control, jobs, signal }: Handles, jobId: string) {
  const row = await control.db
    .selectFrom("worker_machines")
    .select("machine_id")
    .where("job_id", "=", jobId)
    .executeTakeFirstOrThrow();
  const claimed = await jobs.claimById(
    { jobId, machineId: row.machine_id, leaseMs: 60_000 },
    signal,
  );
  if (claimed.kind !== "claimed") throw new Error("Job not claimable");
  await jobs.complete(
    {
      jobId,
      owner: row.machine_id,
      leaseGeneration: claimed.job.lease_generation,
      resultSummary: {},
    },
    signal,
  );
  return row.machine_id;
}

test("queued jobs get created machines up to the cap, each recreated with its own capability", async () => {
  const fixture = await makeMachineManagerFixture();
  try {
    const jobs = [];
    for (let index = 0; index < 3; index++)
      jobs.push(await enqueueWindow(fixture, index));
    await fixture.until(
      (logged) =>
        logged.filter((entry) => entry.event === "machine.recreated").length >=
        2,
    );
    const capability = createCapability(CAPABILITY_SECRET, fixture.clock);
    const creates = fixture.fake.calls.filter(
      (call) => call.operation === "create",
    );
    const updates = fixture.fake.calls.filter(
      (call) => call.operation === "update",
    );
    expect(creates).toHaveLength(2);
    expect(updates).toHaveLength(2);
    for (const create of creates) {
      expect(create.config?.env).toEqual({});
      expect(create.config?.guest.persist_rootfs).toBe("never");
      expect(create.config?.mounts).toEqual([]);
    }
    for (const update of updates) {
      const env = update.config!.env;
      expect(Object.keys(env).sort()).toEqual([
        "API_PRIVATE_URL",
        "JOB_CAPABILITY",
        "JOB_ID",
        "LLM_API_KEY",
        "LLM_BASE_URL",
        "PORT",
      ]);
      // The model key (owner decision A) is the one credential beside the capability.
      expect([env.LLM_BASE_URL, env.LLM_API_KEY]).toEqual([
        "http://127.0.0.1:9/v1/",
        "synthetic-openai-key",
      ]);
      expect(jobs.slice(0, 2)).toContain(env.JOB_ID!);
      expect(
        capability.verify({
          token: env.JOB_CAPABILITY,
          jobId: env.JOB_ID,
          machineId: update.id,
        }),
      ).toBe(true);
      expect(update.config?.restart).toEqual({ policy: "no" });
      expect(update.config?.services[0]).toMatchObject({
        autostart: false,
        autostop: "off",
      });
    }
    expect((await rows(fixture)).map((row) => [row.state, row.job_id])).toEqual(
      [
        ["assigned", jobs[0]!],
        ["assigned", jobs[1]!],
      ],
    );
    const freed = await finish(fixture, jobs[0]!);
    fixture.tick();
    await fixture.until(
      (logged) =>
        logged.filter((entry) => entry.event === "machine.recreated").length >=
        3,
    );
    expect(
      fixture.fake.calls.filter((call) => call.operation === "create"),
    ).toHaveLength(2);
    const last = fixture.fake.calls
      .filter((call) => call.operation === "update")
      .at(-1);
    expect(last?.id).toBe(freed);
    expect(last?.config?.env.JOB_ID).toBe(jobs[2]);
    fixture.tick();
    await fixture.sweep();
    const metrics = fixture.registry.render();
    expect(metrics).toContain('worker_machines{state="assigned"} 2');
    expect(metrics).toContain('worker_machines{state="running"} 0');
    expect(metrics).toContain("worker_assignment_latency_ms_count 3");
    expect(metrics).toContain("worker_recreate_failures_total 0");
  } finally {
    await fixture.cleanup();
  }
});

test("a machine that misses the start timeout is destroyed and its job reassigned to a new one", async () => {
  const fixture = await makeMachineManagerFixture({
    maxMachines: 1,
    startTimeoutMs: 100,
  });
  try {
    const jobId = await enqueueWindow(fixture, 0);
    await fixture.until((logged) =>
      logged.some((entry) => entry.event === "machine.recreated"),
    );
    fixture.clock.advance(100);
    fixture.tick();
    await fixture.until(
      (logged) =>
        logged.filter((entry) => entry.event === "machine.recreated").length ===
        2,
    );
    expect(
      fixture.events().find((entry) => entry.event === "machine.retired"),
    ).toMatchObject({ machineId: "m1", code: "start_timeout" });
    expect([...fixture.fake.machines.keys()]).toEqual(["m2"]);
    expect(
      (await rows(fixture)).map((row) => [
        row.machine_id,
        row.state,
        row.job_id,
      ]),
    ).toEqual([
      ["m1", "destroyed", null],
      ["m2", "assigned", jobId],
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a failed recreate destroys the machine, counts the failure and reassigns the job", async () => {
  const fixture = await makeMachineManagerFixture({ maxMachines: 1 });
  try {
    fixture.fake.failNext("update");
    const jobId = await enqueueWindow(fixture, 0);
    await fixture.until((logged) =>
      logged.some((entry) => entry.event === "machine.recreated"),
    );
    expect(fixture.count("machine.recreate_failed")).toBe(1);
    expect(fixture.registry.render()).toContain(
      "worker_recreate_failures_total 1",
    );
    expect(
      fixture.fake.calls
        .filter((call) => call.operation !== "list")
        .map((call) => [
          call.operation,
          call.operation === "create" ? "name" : call.id,
        ]),
    ).toEqual([
      ["create", "name"],
      ["update", "m1"],
      ["destroy", "m1"],
      ["create", "name"],
      ["update", "m2"],
      ["wait", "m2"],
    ]);
    const final = await rows(fixture);
    expect(final.map((row) => [row.machine_id, row.state, row.job_id])).toEqual(
      [
        ["m1", "destroyed", null],
        ["m2", "assigned", jobId],
      ],
    );
    expect(final[0]!.destroyed_at).not.toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

test("idle machines past their TTL are destroyed after their job finishes", async () => {
  const fixture = await makeMachineManagerFixture({ idleTtlMs: 500 });
  try {
    const jobId = await enqueueWindow(fixture, 0);
    await fixture.until((logged) =>
      logged.some((entry) => entry.event === "machine.recreated"),
    );
    const machineId = await finish(fixture, jobId);
    fixture.tick();
    await fixture.until((logged) =>
      logged.some((entry) => entry.event === "machine.released"),
    );
    expect((await rows(fixture))[0]).toMatchObject({
      state: "dirty",
      job_id: null,
    });
    fixture.clock.advance(500);
    fixture.tick();
    await fixture.until((logged) =>
      logged.some((entry) => entry.event === "machine.destroyed"),
    );
    expect(
      fixture.events().find((entry) => entry.event === "machine.retired"),
    ).toMatchObject({ machineId, code: "idle_ttl" });
    expect(fixture.fake.machines.size).toBe(0);
  } finally {
    await fixture.cleanup();
  }
});

test("reconcile destroys orphans and pending destroys, keeps machines being created and closes vanished rows", async () => {
  const fixture = await makeMachineManagerFixture({}, false);
  const queries = createMachineQueries(fixture.control, TEST_ORDER);
  const now = fixture.clock.now();
  const reserve = (name: string) =>
    queries.reserve(
      { name, imageDigest: "local", now, maxMachines: 8, waiting: 1 },
      fixture.signal,
    );
  for (const [name, id] of [
    ["pending-vanished", "vanished"],
    ["pending-doomed", "doomed"],
  ] as const) {
    await reserve(name);
    await queries.recordCreated(name, id, now, fixture.signal);
  }
  await reserve("being-created");
  await queries.retireOne(
    "doomed",
    { state: "idle", jobId: null },
    now,
    fixture.signal,
  );
  for (const [id, name] of [
    ["orphan", "stray"],
    ["doomed", "pending-doomed"],
    ["fresh", "being-created"],
  ] as const)
    fixture.fake.machines.set(id, {
      id,
      name,
      state: "stopped",
      instanceId: null,
    });
  fixture.clock.advance(1);
  fixture.start();
  try {
    await fixture.until((logged) =>
      logged.some((entry) => entry.event === "machine.reconciled"),
    );
    expect([...fixture.fake.machines.keys()]).toEqual(["fresh"]);
    expect(
      (await rows(fixture)).map((row) => [
        row.machine_id,
        row.state,
        row.destroyed_at === null ? "live" : "closed",
      ]),
    ).toEqual([
      ["being-created", "creating", "live"],
      ["doomed", "destroyed", "closed"],
      ["vanished", "destroyed", "closed"],
    ]);
  } finally {
    await fixture.cleanup();
  }
});

type Logged = Parameters<Parameters<Fixture["until"]>[0]>[0];
const recreated = (count: number) => (logged: Logged) =>
  logged.filter((entry) => entry.event === "machine.recreated").length >= count;

test("while OpenAI's spend limit holds no job is given a machine, and when it lifts the waiting jobs go", async () => {
  const fixture = await makeMachineManagerFixture({}, false);
  try {
    fixture.setLimit({ kind: "held", until: fixture.clock.now() + 600_000 });
    for (let index = 0; index < 3; index++) await enqueueWindow(fixture, index);
    fixture.start();
    await fixture.until((logged) =>
      logged.some((entry) => entry.event === "machine.assignment_held"),
    );
    // Passes go on (the reconcile lists the provider's machines), but nothing is created or recreated.
    fixture.tick();
    await fixture.sweep();
    expect(
      fixture.fake.calls.filter((call) => call.operation !== "list"),
    ).toEqual([]);
    expect(await rows(fixture)).toEqual([]);
    expect(fixture.count("machine.assignment_held")).toBe(1);

    fixture.setLimit({ kind: "open" });
    fixture.tick();
    await fixture.until(recreated(2));
    expect(fixture.count("machine.assignment_released")).toBe(1);
    expect((await rows(fixture)).map((row) => row.state)).toEqual([
      "assigned",
      "assigned",
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("while the limit is probed one job at a time has a machine, however many wait", async () => {
  const fixture = await makeMachineManagerFixture({}, false);
  try {
    fixture.setLimit({ kind: "probing" });
    const jobs = [];
    for (let index = 0; index < 3; index++)
      jobs.push(await enqueueWindow(fixture, index));
    fixture.start();
    await fixture.until(recreated(1));
    fixture.tick();
    await fixture.sweep();
    expect((await rows(fixture)).map((row) => [row.state, row.job_id])).toEqual(
      [["assigned", jobs[0]!]],
    );

    // The probe job ends; the next waiting job is the next probe.
    await finish(fixture, jobs[0]!);
    fixture.tick();
    await fixture.until(recreated(2));
    expect(
      fixture.fake.calls
        .filter((call) => call.operation === "update")
        .map((call) => call.config?.env.JOB_ID),
    ).toEqual([jobs[0], jobs[1]]);
    expect(
      (await rows(fixture)).filter((row) => row.state === "assigned"),
    ).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});
