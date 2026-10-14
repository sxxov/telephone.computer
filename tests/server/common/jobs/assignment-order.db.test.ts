import { createMachineQueries } from "@server/common/control-db/queries/machines";
import { assignmentOrder } from "@server/common/jobs/assignment-order";
import { digest } from "@server/common/platform/digest";
import { expect, test } from "bun:test";
import { makeJobFixture } from "../../../support/job-fixture";

type Fixture = Readonly<
  Pick<
    Awaited<ReturnType<typeof makeJobFixture>>,
    "control" | "jobs" | "signal"
  >
> & {
  readonly clock: {
    readonly now: () => number;
    readonly advance: (ms: number) => void;
  };
};

const chat = (name: string) => digest("chat", name);

/** An active run of the tenant's chat, stored directly (the start route is tested elsewhere). */
async function run(
  fixture: Fixture,
  runId: string,
  tenantId: string,
  chatKey: string,
) {
  await fixture.control.run(
    fixture.control.db.insertInto("history_runs").values({
      id: runId,
      tenant_id: tenantId,
      chat_key: chatKey,
      state: "active",
      windows_total: 192,
      windows_committed: 0,
      created_at: fixture.clock.now(),
      updated_at: fixture.clock.now(),
      plan_digest: runId,
      discovered_messages: 0,
      fetched_messages: 0,
      processed_messages: 0,
      unavailable_messages: 0,
    }),
  );
}

async function enqueue(
  fixture: Fixture,
  input: r<Parameters<Fixture["jobs"]["enqueue"]>[0]>,
) {
  fixture.clock.advance(1);
  const result = await fixture.jobs.enqueue(input, fixture.signal);
  if (result.kind !== "enqueued") throw new Error(result.kind);
  return result.jobId;
}

function history(
  fixture: Fixture,
  runId: string,
  tenantId: string,
  chatKey: string,
  fromWindow = 0,
) {
  return enqueue(fixture, {
    kind: "history",
    idempotencyKey: `history:${runId}:${fromWindow}`,
    priority: 0,
    payload: {
      tenantId,
      chatKey,
      historyRunId: runId,
      fromWindow,
      throughWindow: fromWindow + 63,
      uploadLockGeneration: 1,
    },
  });
}

function live(
  fixture: Fixture,
  tenantId: string,
  chatKey: string,
  key = chatKey,
) {
  return enqueue(fixture, {
    kind: "window",
    idempotencyKey: `window:${key}`,
    priority: 0,
    payload: {
      tenantId,
      chatKey,
      fromSeq: 1,
      throughSeq: 2,
      messageCount: 2,
      digest: digest("window", key),
      uploadLockGeneration: 1,
    },
  });
}

/** Free machines, created idle, for assignment CAS calls. */
async function idle(fixture: Fixture, count: number) {
  await fixture.control.run(
    fixture.control.db.insertInto("worker_machines").values(
      Array.from({ length: count }, (_, index) => ({
        machine_id: `m${index}`,
        state: "idle" as const,
        job_id: null,
        image_digest: "local",
        recreated_at: null,
        created_at: 1,
        destroyed_at: null,
        updated_at: 1,
      })),
    ),
  );
}

async function listed(fixture: Fixture, cap = 2) {
  const rows = await createMachineQueries(
    fixture.control,
    assignmentOrder(cap),
  ).assignable(fixture.clock.now(), 64);
  return rows.map((row) => row.id);
}

test("worker kinds are assigned live windows first, then refinements, suggestions, source edits and history", async () => {
  const fixture = await makeJobFixture();
  try {
    await run(fixture, "run-h", "tenant-h", chat("h"));
    const historyJob = await history(fixture, "run-h", "tenant-h", chat("h"));
    const edit = await enqueue(fixture, {
      kind: "source_change",
      idempotencyKey: "edit",
      priority: 0,
      payload: {
        tenantId: "tenant-e",
        chatKey: chat("e"),
        sourceMessageId: "m-1",
        revision: "r-2",
        revisionOrder: 1,
        fromSeq: 1,
        throughSeq: 5,
        messageCount: 5,
        digest: digest("edit", 1),
        uploadLockGeneration: 1,
      },
    });
    const suggest = await enqueue(fixture, {
      kind: "suggest",
      idempotencyKey: "suggest",
      priority: 0,
      payload: {
        tenantId: "tenant-s",
        chatKey: chat("s"),
        groupId: "group-1",
        targetKey: chat("s"),
        sourceMessageId: "m-1",
        accessEpoch: 0,
        requestingDeviceId: "device-1",
      },
    });
    const refine = await enqueue(fixture, {
      kind: "refine",
      idempotencyKey: "refine",
      priority: 0,
      payload: {
        tenantId: "tenant-r",
        chatKey: chat("r"),
        groupId: "group-1",
        targetKey: chat("r"),
        sourceMessageId: "m-1",
        draftRevision: 1,
        requestingDeviceId: "device-1",
      },
    });
    const window = await live(fixture, "tenant-w", chat("w"));
    expect(await listed(fixture)).toEqual([
      window,
      refine,
      suggest,
      edit,
      historyJob,
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("history goes round-robin to the tenant with the fewest running worker jobs, a chat's oldest window first", async () => {
  const fixture = await makeJobFixture();
  try {
    const ids: Record<string, string> = {};
    const id = (name: string) => ids[name]!;
    for (const tenant of ["a", "b", "c"])
      for (const index of [1, 2, 3]) {
        const name = `${tenant}${index}`;
        await run(fixture, `run-${name}`, `tenant-${tenant}`, chat(name));
        ids[name] = await history(
          fixture,
          `run-${name}`,
          `tenant-${tenant}`,
          chat(name),
        );
      }
    // A later job of run a1 waits behind its first: one chat's history runs in window order.
    const laterA1 = await history(
      fixture,
      "run-a1",
      "tenant-a",
      chat("a1"),
      64,
    );
    // Tenant a already runs a live window.
    const busy = await live(fixture, "tenant-a", chat("a-live"));
    await idle(fixture, 4);
    const queries = createMachineQueries(fixture.control, assignmentOrder(2));
    expect(
      (await queries.assign(busy, fixture.clock.now(), fixture.signal)).kind,
    ).toBe("assigned");
    expect(await listed(fixture)).toEqual([
      id("b1"),
      id("c1"),
      id("a1"),
      id("b2"),
      id("c2"),
      id("a2"),
    ]);
    for (const name of ["b1", "c1", "a1"])
      expect(
        (await queries.assign(id(name), fixture.clock.now(), fixture.signal))
          .kind,
      ).toBe("assigned");
    // a now runs two worker jobs (one history), b and c one each: b and c go first again,
    // and a's third chat waits for the cap of two history machines.
    expect(await listed(fixture)).toEqual([id("b2"), id("c2"), id("a2")]);
    expect(await listed(fixture)).not.toContain(laterA1);
  } finally {
    await fixture.cleanup();
  }
});

test("a tenant at the history cap gets no machine, in the listing or by a direct assignment", async () => {
  const fixture = await makeJobFixture();
  try {
    const jobs = [];
    for (const index of [1, 2, 3]) {
      await run(fixture, `run-${index}`, "tenant-a", chat(`a${index}`));
      jobs.push(
        await history(fixture, `run-${index}`, "tenant-a", chat(`a${index}`)),
      );
    }
    await run(fixture, "run-b", "tenant-b", chat("b"));
    const other = await history(fixture, "run-b", "tenant-b", chat("b"));
    await idle(fixture, 4);
    const queries = createMachineQueries(fixture.control, assignmentOrder(2));
    const now = fixture.clock.now();
    expect((await queries.assign(jobs[0]!, now, fixture.signal)).kind).toBe(
      "assigned",
    );
    expect((await queries.assign(jobs[1]!, now, fixture.signal)).kind).toBe(
      "assigned",
    );
    expect(await listed(fixture)).toEqual([other]);
    expect(await queries.assign(jobs[2]!, now, fixture.signal)).toEqual({
      kind: "not_assignable",
    });
    expect((await queries.assign(other, now, fixture.signal)).kind).toBe(
      "assigned",
    );
    // With a cap of three the same tenant may take the third.
    expect(await listed(fixture, 3)).toEqual([jobs[2]!]);
  } finally {
    await fixture.cleanup();
  }
});

test("a paused or cancelled run gets no machine; a chat whose next window waits on a retry waits whole", async () => {
  const fixture = await makeJobFixture();
  try {
    await run(fixture, "run-1", "tenant-a", chat("a"));
    const first = await history(fixture, "run-1", "tenant-a", chat("a"));
    const second = await history(fixture, "run-1", "tenant-a", chat("a"), 64);
    await idle(fixture, 2);
    const queries = createMachineQueries(fixture.control, assignmentOrder(2));
    const setRun = (state: "active" | "paused" | "cancelled") =>
      fixture.control.run(
        fixture.control.db
          .updateTable("history_runs")
          .set({ state })
          .where("id", "=", "run-1"),
      );
    expect(await listed(fixture)).toEqual([first]);
    await setRun("paused");
    expect(await listed(fixture)).toEqual([]);
    expect(
      await queries.assign(first, fixture.clock.now(), fixture.signal),
    ).toEqual({
      kind: "not_assignable",
    });
    await setRun("active");
    // The first job backs off after a failure: the second does not jump ahead of it.
    await fixture.control.run(
      fixture.control.db
        .updateTable("jobs")
        .set({ run_after: fixture.clock.now() + 1000 })
        .where("id", "=", first),
    );
    expect(await listed(fixture)).toEqual([]);
    fixture.clock.advance(1000);
    expect(await listed(fixture)).toEqual([first]);
    await setRun("cancelled");
    expect(await listed(fixture)).toEqual([]);
    expect(
      await queries.assign(second, fixture.clock.now(), fixture.signal),
    ).toEqual({
      kind: "not_assignable",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a job still queued when its run finished gets a machine, where it finds nothing left and completes", async () => {
  const fixture = await makeJobFixture();
  try {
    await run(fixture, "run-1", "tenant-a", chat("a"));
    // Its worker died after committing the run's last window, so the reaper requeued it.
    const requeued = await history(fixture, "run-1", "tenant-a", chat("a"));
    await idle(fixture, 1);
    await fixture.control.run(
      fixture.control.db
        .updateTable("history_runs")
        .set({ state: "done" })
        .where("id", "=", "run-1"),
    );
    expect(await listed(fixture)).toEqual([requeued]);
    const queries = createMachineQueries(fixture.control, assignmentOrder(2));
    expect(
      await queries.assign(requeued, fixture.clock.now(), fixture.signal),
    ).toEqual({ kind: "assigned", machineId: "m0" });
  } finally {
    await fixture.cleanup();
  }
});

test("a leased history job yields for a waiting live window, a pause or a cancel, and requeues without spending an attempt", async () => {
  const fixture = await makeJobFixture({ maxAttempts: 3 });
  try {
    const chatKey = chat("a");
    await run(fixture, "run-1", "tenant-a", chatKey);
    const jobId = await history(fixture, "run-1", "tenant-a", chatKey);
    await idle(fixture, 2);
    const queries = createMachineQueries(fixture.control, assignmentOrder(2));
    const claim = async () => {
      const assigned = await queries.assign(
        jobId,
        fixture.clock.now(),
        fixture.signal,
      );
      if (assigned.kind !== "assigned") throw new Error(assigned.kind);
      const claimed = await fixture.jobs.claimById(
        { jobId, machineId: assigned.machineId, leaseMs: 100 },
        fixture.signal,
      );
      if (claimed.kind !== "claimed") throw new Error(claimed.kind);
      return {
        jobId,
        owner: assigned.machineId,
        leaseGeneration: claimed.job.lease_generation,
      };
    };
    const beat = (lease: r<Awaited<ReturnType<typeof claim>>>) =>
      fixture.jobs.heartbeat({ ...lease, leaseMs: 100 }, fixture.signal);
    const job = () =>
      fixture.control.db
        .selectFrom("jobs")
        .select(["state", "attempt", "max_attempts", "lease_owner"])
        .where("id", "=", jobId)
        .executeTakeFirstOrThrow();
    const sweep = () =>
      fixture.control.run(
        fixture.control.db
          .updateTable("worker_machines")
          .set({ state: "idle", job_id: null })
          .where("state", "in", ["assigned", "running"]),
      );

    let lease = await claim();
    expect(await beat(lease)).toEqual({ kind: "ok" });
    const window = await live(fixture, "tenant-a", chatKey);
    expect(await beat(lease)).toEqual({ kind: "yield" });
    expect(await fixture.jobs.yield(lease, fixture.signal)).toEqual({
      kind: "ok",
    });
    expect(await job()).toEqual({
      state: "queued",
      attempt: 1,
      max_attempts: 4,
      lease_owner: null,
    });
    await sweep();
    // The live window goes first; the history job of the same chat waits for it.
    expect(await listed(fixture)).toEqual([window, jobId]);
    await fixture.control.run(
      fixture.control.db
        .updateTable("jobs")
        .set({ state: "succeeded" })
        .where("id", "=", window),
    );

    lease = await claim();
    expect(await beat(lease)).toEqual({ kind: "ok" });
    await fixture.control.run(
      fixture.control.db
        .updateTable("history_runs")
        .set({ state: "paused" })
        .where("id", "=", "run-1"),
    );
    expect(await beat(lease)).toEqual({ kind: "yield" });
    expect(await fixture.jobs.yield(lease, fixture.signal)).toEqual({
      kind: "ok",
    });
    expect(await job()).toEqual({
      state: "queued",
      attempt: 2,
      max_attempts: 5,
      lease_owner: null,
    });
    await sweep();

    await fixture.control.run(
      fixture.control.db
        .updateTable("history_runs")
        .set({ state: "active" })
        .where("id", "=", "run-1"),
    );
    lease = await claim();
    await fixture.control.run(
      fixture.control.db
        .updateTable("history_runs")
        .set({ state: "cancelled" })
        .where("id", "=", "run-1"),
    );
    expect(await beat(lease)).toEqual({ kind: "yield" });
    expect(await fixture.jobs.yield(lease, fixture.signal)).toEqual({
      kind: "ok",
    });
    expect((await job()).state).toBe("cancelled");
  } finally {
    await fixture.cleanup();
  }
});

test("a cancelled run's job is cancelled, not requeued, when its lease expires or it fails", async () => {
  const fixture = await makeJobFixture({ maxAttempts: 3 });
  try {
    await run(fixture, "run-1", "tenant-a", chat("a"));
    const expiring = await history(fixture, "run-1", "tenant-a", chat("a"));
    await run(fixture, "run-2", "tenant-a", chat("b"));
    const failing = await history(fixture, "run-2", "tenant-a", chat("b"));
    await idle(fixture, 2);
    const queries = createMachineQueries(fixture.control, assignmentOrder(2));
    const leases = [];
    for (const jobId of [expiring, failing]) {
      const assigned = await queries.assign(
        jobId,
        fixture.clock.now(),
        fixture.signal,
      );
      if (assigned.kind !== "assigned") throw new Error(assigned.kind);
      const claimed = await fixture.jobs.claimById(
        { jobId, machineId: assigned.machineId, leaseMs: 100 },
        fixture.signal,
      );
      if (claimed.kind !== "claimed") throw new Error(claimed.kind);
      leases.push({
        jobId,
        owner: assigned.machineId,
        leaseGeneration: claimed.job.lease_generation,
      });
    }
    await fixture.control.run(
      fixture.control.db
        .updateTable("history_runs")
        .set({ state: "cancelled" }),
    );
    expect(
      await fixture.jobs.fail(
        { ...leases[1]!, retryable: true, errorCode: "worker_error" },
        fixture.signal,
      ),
    ).toEqual({ kind: "ok" });
    fixture.clock.advance(100);
    expect(
      (await fixture.jobs.reap(fixture.clock.now(), fixture.signal)).total,
    ).toBe(1);
    const states = await fixture.control.db
      .selectFrom("jobs")
      .select(["id", "state"])
      .execute();
    expect(new Map(states.map((job) => [job.id, job.state]))).toEqual(
      new Map([
        [expiring, "cancelled"],
        [failing, "cancelled"],
      ]),
    );
  } finally {
    await fixture.cleanup();
  }
});
