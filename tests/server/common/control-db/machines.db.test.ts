import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { createMachineQueries } from "@server/common/control-db/queries/machines";
import { expect, test } from "bun:test";
import { makeJobFixture } from "../../../support/job-fixture";
import { TEST_ORDER } from "../../../support/machine-manager-fixture";

type Jobs = Awaited<ReturnType<typeof makeJobFixture>>["jobs"];

const chatA = "a".repeat(64);
const chatB = "b".repeat(64);

async function enqueueWindow(
  { jobs, signal }: { readonly jobs: Jobs; readonly signal: AbortSignal },
  key: string,
  tenantId: string,
  chatKey: string,
) {
  const result = await jobs.enqueue(
    {
      kind: "window",
      idempotencyKey: key,
      priority: 1,
      payload: {
        tenantId,
        chatKey,
        fromSeq: 0,
        throughSeq: 1,
        messageCount: 2,
        digest: "c".repeat(64),
        uploadLockGeneration: 1,
      },
    },
    signal,
  );
  if (result.kind === "capacity_exhausted") throw new Error("Queue full");
  return result.jobId;
}

async function idleMachines(
  {
    control,
    clock,
    signal,
  }: {
    readonly control: ControlDb;
    readonly clock: { readonly now: () => number };
    readonly signal: AbortSignal;
  },
  names: readonly string[],
) {
  const queries = createMachineQueries(control, TEST_ORDER);
  for (const [index, name] of names.entries()) {
    expect(
      await queries.reserve(
        {
          name: `pending-${name}`,
          imageDigest: "local",
          now: clock.now(),
          maxMachines: 8,
          waiting: index + 1,
        },
        signal,
      ),
    ).toBe("reserved");
    expect(
      await queries.recordCreated(`pending-${name}`, name, clock.now(), signal),
    ).toBe(true);
  }
  return queries;
}

async function machineRows({ control }: { readonly control: ControlDb }) {
  return control.db
    .selectFrom("worker_machines")
    .select(["machine_id", "state", "job_id"])
    .orderBy("machine_id")
    .execute();
}

test("concurrent reservers on separate connections never exceed the pool cap", async () => {
  const fixture = await makeJobFixture();
  const clients = await Promise.all(
    Array.from({ length: 6 }, () =>
      openControlDb({ url: fixture.url, logger: fixture.logger }),
    ),
  );
  try {
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        createMachineQueries(
          clients[index % clients.length]!,
          TEST_ORDER,
        ).reserve(
          {
            name: `creating-${index}`,
            imageDigest: "local",
            now: fixture.clock.now(),
            maxMachines: 8,
            waiting: 100,
          },
          fixture.signal,
        ),
      ),
    );
    expect(results.filter((result) => result === "reserved")).toHaveLength(8);
    expect(results.filter((result) => result === "pool_full")).toHaveLength(22);
    expect(
      await createMachineQueries(fixture.control, TEST_ORDER).counts(),
    ).toEqual(new Map([["creating", 8]]));
  } finally {
    await Promise.all(clients.map((client) => client.close()));
    await fixture.cleanup();
  }
});

test("pending creates cover waiting jobs before another machine is reserved", async () => {
  const fixture = await makeJobFixture();
  try {
    const queries = createMachineQueries(fixture.control, TEST_ORDER);
    const input = {
      imageDigest: "local",
      now: fixture.clock.now(),
      maxMachines: 8,
    };
    expect(
      await queries.reserve(
        { ...input, name: "first", waiting: 1 },
        fixture.signal,
      ),
    ).toBe("reserved");
    expect(
      await queries.reserve(
        { ...input, name: "second", waiting: 1 },
        fixture.signal,
      ),
    ).toBe("pending");
    expect(
      await queries.reserve(
        { ...input, name: "third", waiting: 2 },
        fixture.signal,
      ),
    ).toBe("reserved");
  } finally {
    await fixture.cleanup();
  }
});

test("one machine per job: a CAS moves one free machine and the unique index refuses a second", async () => {
  const fixture = await makeJobFixture();
  try {
    const queries = await idleMachines(fixture, ["m1", "m2"]);
    const jobId = await enqueueWindow(fixture, "w1", "owner-1", chatA);
    const now = fixture.clock.now();
    const first = await queries.assign(jobId, now, fixture.signal);
    expect(first.kind).toBe("assigned");
    expect(await queries.assign(jobId, now, fixture.signal)).toEqual({
      kind: "not_assignable",
    });
    const free =
      first.kind === "assigned" && first.machineId === "m1" ? "m2" : "m1";
    await expect(
      fixture.control.run(
        fixture.control.db
          .updateTable("worker_machines")
          .set({ state: "assigned", job_id: jobId })
          .where("machine_id", "=", free),
      ),
    ).rejects.toThrow(/UNIQUE constraint failed: worker_machines\.job_id/);
    const second = await enqueueWindow(fixture, "w2", "owner-1", chatB);
    expect(await queries.assign(second, now, fixture.signal)).toEqual({
      kind: "assigned",
      machineId: free,
    });
    const third = await enqueueWindow(fixture, "w3", "owner-2", chatB);
    expect(await queries.assign(third, now, fixture.signal)).toEqual({
      kind: "no_machine",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a chat's second fencing job waits while the first is assigned or leased", async () => {
  const fixture = await makeJobFixture();
  try {
    const queries = await idleMachines(fixture, ["m1", "m2", "m3"]);
    const first = await enqueueWindow(fixture, "w1", "owner-1", chatA);
    fixture.clock.advance(1);
    const second = await enqueueWindow(fixture, "w2", "owner-1", chatA);
    fixture.clock.advance(1);
    const suggest = await fixture.jobs.enqueue(
      {
        kind: "suggest",
        idempotencyKey: "s1",
        priority: 1,
        payload: {
          tenantId: "owner-2",
          chatKey: chatA,
          groupId: "group-1",
          targetKey: chatA,
          sourceMessageId: "message-1",
          accessEpoch: 0,
          requestingDeviceId: "device-1",
        },
      },
      fixture.signal,
    );
    if (suggest.kind === "capacity_exhausted") throw new Error("Queue full");
    const now = fixture.clock.now();
    expect(
      (await queries.assignable(now, 10)).map((job) => [job.id, job.fencing]),
    ).toEqual([
      [first, 1],
      [second, 1],
      [suggest.jobId, 0],
    ]);
    const assigned = await queries.assign(first, now, fixture.signal);
    if (assigned.kind !== "assigned") throw new Error("First job unassigned");
    expect(await queries.assign(second, now, fixture.signal)).toEqual({
      kind: "not_assignable",
    });
    expect((await queries.assignable(now, 10)).map((job) => job.id)).toEqual([
      suggest.jobId,
    ]);
    const claimed = await fixture.jobs.claimById(
      { jobId: first, machineId: assigned.machineId, leaseMs: 100 },
      fixture.signal,
    );
    expect(claimed.kind).toBe("claimed");
    expect(await queries.assign(second, now, fixture.signal)).toEqual({
      kind: "not_assignable",
    });
    expect(
      (await queries.assign(suggest.jobId, now, fixture.signal)).kind,
    ).toBe("assigned");
  } finally {
    await fixture.cleanup();
  }
});

test("claim runs the machine, completion frees it dirty and the reaper dirties a lost one", async () => {
  const fixture = await makeJobFixture();
  try {
    const queries = await idleMachines(fixture, ["m1", "m2"]);
    const done = await enqueueWindow(fixture, "done", "owner-1", chatA);
    const lost = await enqueueWindow(fixture, "lost", "owner-1", chatB);
    const now = fixture.clock.now();
    const leases = [];
    for (const jobId of [done, lost]) {
      const assigned = await queries.assign(jobId, now, fixture.signal);
      if (assigned.kind !== "assigned") throw new Error("Unassigned job");
      const claimed = await fixture.jobs.claimById(
        { jobId, machineId: assigned.machineId, leaseMs: 100 },
        fixture.signal,
      );
      if (claimed.kind !== "claimed") throw new Error("Unclaimed job");
      leases.push({ jobId, machineId: assigned.machineId, job: claimed.job });
    }
    expect((await machineRows(fixture)).map((row) => row.state)).toEqual([
      "running",
      "running",
    ]);
    const finished = leases[0]!;
    await fixture.jobs.complete(
      {
        jobId: finished.jobId,
        owner: finished.machineId,
        leaseGeneration: finished.job.lease_generation,
        resultSummary: {},
      },
      fixture.signal,
    );
    const policy = { startTimeoutMs: 1000, idleTtlMs: 1000, limit: 10 };
    expect(
      (await queries.sweep({ now, ...policy }, fixture.signal)).released,
    ).toEqual([finished.machineId]);
    fixture.clock.advance(100);
    await fixture.jobs.reap(fixture.clock.now(), fixture.signal);
    expect(await machineRows(fixture)).toEqual([
      { machine_id: "m1", state: "dirty", job_id: null },
      { machine_id: "m2", state: "dirty", job_id: null },
    ]);
    expect(
      (await queries.assign(lost, fixture.clock.now(), fixture.signal)).kind,
    ).toBe("assigned");
  } finally {
    await fixture.cleanup();
  }
});

test("the sweep retires start timeouts, idle machines and stale creates; a late create finds its row gone", async () => {
  const fixture = await makeJobFixture();
  try {
    const queries = await idleMachines(fixture, ["m1", "m2"]);
    const jobId = await enqueueWindow(fixture, "w1", "owner-1", chatA);
    const assigned = await queries.assign(
      jobId,
      fixture.clock.now(),
      fixture.signal,
    );
    if (assigned.kind !== "assigned") throw new Error("Unassigned job");
    const idle = assigned.machineId === "m1" ? "m2" : "m1";
    expect(
      await queries.reserve(
        {
          name: "slow-create",
          imageDigest: "local",
          now: fixture.clock.now(),
          maxMachines: 8,
          waiting: 1,
        },
        fixture.signal,
      ),
    ).toBe("reserved");
    const policy = { startTimeoutMs: 100, idleTtlMs: 200, limit: 10 };
    fixture.clock.advance(100);
    const timedOut = await queries.sweep(
      { now: fixture.clock.now(), ...policy },
      fixture.signal,
    );
    expect(timedOut).toMatchObject({
      startTimedOut: [assigned.machineId],
      idleExpired: [],
      staleCreating: ["slow-create"],
    });
    expect(
      await queries.recordCreated(
        "slow-create",
        "late",
        fixture.clock.now(),
        fixture.signal,
      ),
    ).toBe(false);
    fixture.clock.advance(100);
    expect(
      (
        await queries.sweep(
          { now: fixture.clock.now(), ...policy },
          fixture.signal,
        )
      ).idleExpired,
    ).toEqual([idle]);
    expect(
      (await queries.assignable(fixture.clock.now(), 10)).map((job) => job.id),
    ).toEqual([jobId]);
    await queries.confirmDestroyed(
      ["m1", "m2"],
      fixture.clock.now(),
      fixture.signal,
    );
    expect(await queries.counts()).toEqual(new Map([["destroyed", 1]]));
  } finally {
    await fixture.cleanup();
  }
});

test("rows whose machine vanished close, except creating rows and rows changed after the listing", async () => {
  const fixture = await makeJobFixture();
  try {
    const queries = await idleMachines(fixture, ["m1", "m2"]);
    expect(
      await queries.reserve(
        {
          name: "creating",
          imageDigest: "local",
          now: fixture.clock.now(),
          maxMachines: 8,
          waiting: 1,
        },
        fixture.signal,
      ),
    ).toBe("reserved");
    const listedAt = fixture.clock.now();
    fixture.clock.advance(10);
    const jobId = await enqueueWindow(fixture, "w1", "owner-1", chatA);
    const assigned = await queries.assign(
      jobId,
      fixture.clock.now(),
      fixture.signal,
    );
    if (assigned.kind !== "assigned") throw new Error("Unassigned job");
    expect(
      await queries.markGone(
        ["m1", "m2", "creating"],
        listedAt + 5,
        fixture.clock.now(),
        fixture.signal,
      ),
    ).toEqual([assigned.machineId === "m1" ? "m2" : "m1"]);
    expect((await queries.live()).map((row) => row.machine_id).sort()).toEqual([
      "creating",
      assigned.machineId,
    ]);
  } finally {
    await fixture.cleanup();
  }
});
