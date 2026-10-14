import type { ControlDb } from "@server/common/control-db/client";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  createSeededJobRandom,
  makeJobFixture,
} from "../../../support/job-fixture";

type Jobs = ReturnType<typeof createJobLifecycle>;
const chatKey = "a".repeat(64);
const digest = "b".repeat(64);
const windowPayload = {
  tenantId: "owner-1",
  chatKey,
  fromSeq: 1,
  throughSeq: 2,
  messageCount: 2,
  digest,
  uploadLockGeneration: 1,
};
const historyPayload = {
  tenantId: "owner-1",
  chatKey,
  historyRunId: "run-1",
  fromWindow: 0,
  throughWindow: 1,
  uploadLockGeneration: 1,
};

async function assignMachines(
  control: ControlDb,
  assignments: r<readonly { machineId: string; jobId: string }[]>,
) {
  await control.batch(
    assignments.map(({ machineId, jobId }) =>
      control.db.insertInto("worker_machines").values({
        machine_id: machineId,
        state: "assigned",
        job_id: jobId,
        image_digest: digest,
        recreated_at: 1000,
        created_at: 1000,
        destroyed_at: null,
      }),
    ),
  );
}

async function enqueueWorker(
  jobs: Jobs,
  signal: AbortSignal,
  kind: "history" | "window",
  key: string,
) {
  const result = await jobs.enqueue(
    {
      kind,
      idempotencyKey: key,
      priority: kind === "history" ? 10 : 1,
      payload: kind === "history" ? historyPayload : windowPayload,
    },
    signal,
  );
  if (result.kind === "capacity_exhausted")
    throw new Error("Fixture queue is full");
  return result.jobId;
}

async function enqueueControl(jobs: Jobs, signal: AbortSignal, key: string) {
  const result = await jobs.enqueue(
    {
      kind: "provision_tenant",
      idempotencyKey: key,
      priority: 1,
      payload: { tenantId: "owner-1" },
    },
    signal,
  );
  if (result.kind === "capacity_exhausted")
    throw new Error("Fixture queue is full");
  return result.jobId;
}

async function claimControl(jobs: Jobs, signal: AbortSignal) {
  const job = await jobs.claim(
    {
      kinds: ["provision_tenant"],
      owner: "runner-1",
      leaseMs: 100,
    },
    signal,
  );
  if (job === null) throw new Error("Fixture job is not claimable");
  return job;
}

function lease(job: r<Awaited<ReturnType<typeof claimControl>>>) {
  return {
    jobId: job.id,
    owner: "runner-1",
    leaseGeneration: job.lease_generation,
  };
}

test("enqueue preserves duplicates at capacity and kicks only newly durable work", async () => {
  let kicks = 0;
  const fixture = await makeJobFixture({
    maxQueuedJobs: 1,
    onEnqueued: () => {
      kicks++;
    },
  });
  try {
    const id = await enqueueControl(fixture.jobs, fixture.signal, "same-work");
    expect(
      await fixture.jobs.enqueue(
        {
          kind: "provision_tenant",
          idempotencyKey: "same-work",
          priority: 1,
          payload: { tenantId: "owner-1" },
        },
        fixture.signal,
      ),
    ).toEqual({ kind: "duplicate", jobId: id });
    expect(
      await fixture.jobs.enqueue(
        {
          kind: "provision_tenant",
          idempotencyKey: "other-work",
          priority: 1,
          payload: { tenantId: "owner-1" },
        },
        fixture.signal,
      ),
    ).toEqual({ kind: "capacity_exhausted" });
    expect(kicks).toBe(1);
    expect(
      await fixture.control.db.selectFrom("jobs").select("id").execute(),
    ).toEqual([{ id }]);
  } finally {
    await fixture.cleanup();
  }
});

test("claim, heartbeat, checkpoint and complete persist their guarded transitions", async () => {
  const fixture = await makeJobFixture();
  try {
    const id = await enqueueControl(
      fixture.jobs,
      fixture.signal,
      "complete-work",
    );
    const job = await claimControl(fixture.jobs, fixture.signal);
    expect(job).toMatchObject({
      id,
      state: "leased",
      attempt: 1,
      lease_generation: 1,
    });
    fixture.clock.advance(10);
    expect(
      await fixture.jobs.heartbeat(
        { ...lease(job), leaseMs: 200 },
        fixture.signal,
      ),
    ).toEqual({ kind: "ok" });
    const effects = [
      fixture.control.db
        .updateTable("groups")
        .set({ access_epoch: sql`access_epoch + 1` })
        .where("id", "=", "group-1")
        .compile(),
    ];
    expect(
      await fixture.jobs.checkpoint(
        { ...lease(job), progress: { createDispatched: true }, effects },
        fixture.signal,
      ),
    ).toEqual({ kind: "ok" });
    expect(
      await fixture.jobs.complete(
        { ...lease(job), resultSummary: { committedCount: 2 }, effects },
        fixture.signal,
      ),
    ).toEqual({ kind: "ok" });
    const saved = await fixture.control.db
      .selectFrom("jobs")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(saved).toMatchObject({
      state: "succeeded",
      progress: '{"createDispatched":true}',
      result_summary: '{"committedCount":2}',
      lease_owner: null,
      lease_expires_at: null,
    });
    expect(
      await fixture.control.db
        .selectFrom("groups")
        .select("access_epoch")
        .where("id", "=", "group-1")
        .executeTakeFirstOrThrow(),
    ).toEqual({ access_epoch: 2 });
    expect(
      await fixture.jobs.claim(
        { kinds: ["provision_tenant"], owner: "runner-2", leaseMs: 100 },
        fixture.signal,
      ),
    ).toBeNull();
    expect(
      await fixture.control.db
        .selectFrom("job_lease_guards")
        .selectAll()
        .execute(),
    ).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

test("release removes the claim attempt and respects its injected retry delay", async () => {
  const fixture = await makeJobFixture();
  try {
    const id = await enqueueControl(
      fixture.jobs,
      fixture.signal,
      "release-work",
    );
    const job = await claimControl(fixture.jobs, fixture.signal);
    expect(
      await fixture.jobs.release(
        { ...lease(job), retryAfterMs: 50 },
        fixture.signal,
      ),
    ).toEqual({ kind: "ok" });
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "attempt", "run_after"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "queued", attempt: 0, run_after: 1050 });
    expect(
      await fixture.jobs.claim(
        { kinds: ["provision_tenant"], owner: "runner-1", leaseMs: 100 },
        fixture.signal,
      ),
    ).toBeNull();
    fixture.clock.advance(50);
    const retried = await claimControl(fixture.jobs, fixture.signal);
    expect(retried.attempt).toBe(1);
    expect(retried.lease_generation).toBe(2);
  } finally {
    await fixture.cleanup();
  }
});

test("seeded full jitter grows to its cap and the claim-counted maximum is final", async () => {
  const expectedRandom = createSeededJobRandom(7);
  const fixture = await makeJobFixture({
    maxAttempts: 8,
    random: createSeededJobRandom(7),
  });
  try {
    const id = await enqueueControl(fixture.jobs, fixture.signal, "retry-work");
    for (let attempt = 1; attempt <= 8; attempt++) {
      expectedRandom();
      const job = await claimControl(fixture.jobs, fixture.signal);
      expect(job.attempt).toBe(attempt);
      const cap = Math.min(100, 5 * 2 ** (attempt - 1));
      const delay = Math.floor(expectedRandom() * cap);
      const now = fixture.clock.now();
      expect(
        await fixture.jobs.fail(
          { ...lease(job), retryable: true, errorCode: "upstream_unavailable" },
          fixture.signal,
        ),
      ).toEqual({ kind: "ok" });
      const saved = await fixture.control.db
        .selectFrom("jobs")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      expect(saved.run_after).toBe(now + delay);
      expect(saved.error_code).toBe("upstream_unavailable");
      expect(saved.state).toBe(attempt === 8 ? "failed_final" : "queued");
      fixture.clock.set(saved.run_after);
    }
    expect(
      await fixture.jobs.claim(
        { kinds: ["provision_tenant"], owner: "runner-1", leaseMs: 100 },
        fixture.signal,
      ),
    ).toBeNull();
    expect(
      (
        await fixture.jobs.enqueue(
          {
            kind: "provision_tenant",
            idempotencyKey: "retry-work",
            priority: 1,
            payload: { tenantId: "owner-1" },
          },
          fixture.signal,
        )
      ).kind,
    ).toBe("enqueued");
  } finally {
    await fixture.cleanup();
  }
});

test("email completion, nonretryable failure and exhausted expiry clear sensitive payloads", async () => {
  const fixture = await makeJobFixture({ maxAttempts: 1 });
  try {
    for (const outcome of ["failed", "succeeded", "expired"] as const) {
      const result = await fixture.jobs.enqueue(
        {
          kind: "send_email",
          idempotencyKey: outcome,
          priority: 1,
          payload: {
            template: "verify_email",
            to: "person@example.test",
            url: "https://example.test/verify/token",
          },
        },
        fixture.signal,
      );
      if (result.kind === "capacity_exhausted")
        throw new Error("Fixture queue is full");
      const job = await fixture.jobs.claim(
        { kinds: ["send_email"], owner: "runner-1", leaseMs: 100 },
        fixture.signal,
      );
      if (job === null) throw new Error("Email is not claimable");
      if (outcome === "failed")
        await fixture.jobs.fail(
          { ...lease(job), retryable: false, errorCode: "address_rejected" },
          fixture.signal,
        );
      else if (outcome === "succeeded")
        await fixture.jobs.complete(
          { ...lease(job), resultSummary: { processedCount: 1 } },
          fixture.signal,
        );
      else {
        fixture.clock.advance(100);
        expect(
          (await fixture.jobs.reap(fixture.clock.now(), fixture.signal))
            .failedFinal,
        ).toBe(1);
      }
      expect(
        await fixture.control.db
          .selectFrom("jobs")
          .select(["state", "payload"])
          .where("id", "=", result.jobId)
          .executeTakeFirstOrThrow(),
      ).toEqual({
        state: outcome === "succeeded" ? "succeeded" : "failed_final",
        payload: "{}",
      });
    }
    expect(fixture.lines.join("")).not.toContain("person@example.test");
    expect(fixture.lines.join("")).not.toContain("verify/token");
  } finally {
    await fixture.cleanup();
  }
});

test("worker claims require assignment, exclude simultaneous chat fences and let history yield", async () => {
  const fixture = await makeJobFixture();
  try {
    const historyId = await enqueueWorker(
      fixture.jobs,
      fixture.signal,
      "history",
      "history",
    );
    const windowId = await enqueueWorker(
      fixture.jobs,
      fixture.signal,
      "window",
      "window",
    );
    expect(
      await fixture.jobs.claimById(
        { jobId: historyId, machineId: "unassigned", leaseMs: 100 },
        fixture.signal,
      ),
    ).toEqual({ kind: "not_claimable" });
    await assignMachines(fixture.control, [
      { machineId: "machine-history", jobId: historyId },
      { machineId: "machine-window", jobId: windowId },
    ]);
    const claimed = await fixture.jobs.claimById(
      { jobId: historyId, machineId: "machine-history", leaseMs: 100 },
      fixture.signal,
    );
    expect(claimed.kind).toBe("claimed");
    if (claimed.kind !== "claimed") throw new Error("History is not leased");
    expect(
      await fixture.jobs.claimById(
        { jobId: windowId, machineId: "machine-window", leaseMs: 100 },
        fixture.signal,
      ),
    ).toEqual({ kind: "busy" });
    expect(
      await fixture.jobs.heartbeat(
        {
          jobId: historyId,
          owner: "machine-history",
          leaseGeneration: claimed.job.lease_generation,
          leaseMs: 100,
        },
        fixture.signal,
      ),
    ).toEqual({ kind: "yield" });
    expect(
      await fixture.jobs.checkpoint(
        {
          jobId: historyId,
          owner: "machine-history",
          leaseGeneration: claimed.job.lease_generation,
          progress: {
            windowsTotal: 2,
            windowsCommitted: 1,
            messagesProcessed: 10,
            lastWindowRef: "window-0",
          },
        },
        fixture.signal,
      ),
    ).toEqual({ kind: "ok" });
    const row = await fixture.control.db
      .selectFrom("jobs")
      .selectAll()
      .where("id", "=", historyId)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({ tenant_id: "owner-1", chat_key: chatKey });
    expect(JSON.parse(row.progress)).toEqual({
      windowsTotal: 2,
      windowsCommitted: 1,
      messagesProcessed: 10,
      lastWindowRef: "window-0",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("reaper requeues an expired worker and dirties only its assigned machine", async () => {
  const fixture = await makeJobFixture();
  try {
    const jobId = await enqueueWorker(
      fixture.jobs,
      fixture.signal,
      "window",
      "expired-worker",
    );
    await assignMachines(fixture.control, [
      { machineId: "expired-machine", jobId },
      { machineId: "other-machine", jobId: "other-job" },
    ]);
    const claimed = await fixture.jobs.claimById(
      { jobId, machineId: "expired-machine", leaseMs: 100 },
      fixture.signal,
    );
    expect(claimed.kind).toBe("claimed");
    fixture.clock.advance(100);
    expect(
      await fixture.jobs.reap(fixture.clock.now(), fixture.signal),
    ).toEqual({
      total: 1,
      requeued: 1,
      failedFinal: 0,
      expired: [{ kind: "window", count: 1 }],
    });
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "attempt", "error_code"])
        .where("id", "=", jobId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "queued", attempt: 1, error_code: "lease_expired" });
    expect(
      await fixture.control.db
        .selectFrom("worker_machines")
        .select(["machine_id", "state"])
        .orderBy("machine_id")
        .execute(),
    ).toEqual([
      { machine_id: "expired-machine", state: "dirty" },
      { machine_id: "other-machine", state: "assigned" },
    ]);
    expect(
      await fixture.control.db
        .selectFrom("job_lease_guards")
        .selectAll()
        .execute(),
    ).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

test("reaping counts claims once and caps each expired-lease batch", async () => {
  const fixture = await makeJobFixture({ maxAttempts: 1, reapBatchSize: 1 });
  try {
    const id = await enqueueControl(
      fixture.jobs,
      fixture.signal,
      "expired-control",
    );
    await claimControl(fixture.jobs, fixture.signal);
    await enqueueControl(fixture.jobs, fixture.signal, "still-valid");
    await claimControl(fixture.jobs, fixture.signal);
    fixture.clock.advance(100);
    const first = await fixture.jobs.reap(fixture.clock.now(), fixture.signal);
    expect(first).toMatchObject({
      total: 1,
      failedFinal: 1,
      requeued: 0,
      expired: [{ kind: "provision_tenant", count: 1 }],
    });
    const firstRow = await fixture.control.db
      .selectFrom("jobs")
      .select(["state", "attempt", "error_code"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(firstRow).toEqual({
      state: "failed_final",
      attempt: 1,
      error_code: "lease_expired",
    });
    expect(
      (await fixture.jobs.reap(fixture.clock.now(), fixture.signal)).total,
    ).toBe(1);
    expect(
      (await fixture.jobs.reap(fixture.clock.now(), fixture.signal)).total,
    ).toBe(0);
  } finally {
    await fixture.cleanup();
  }
});

test("job JSON CHECK accepts the exact column bound and rejects larger writes", async () => {
  const fixture = await makeJobFixture();
  try {
    const id = await enqueueControl(fixture.jobs, fixture.signal, "json-bound");
    const bounded = JSON.stringify({ id: "x".repeat(4087) });
    expect(bounded.length).toBe(4096);
    await fixture.control.withWriteRetry(
      () =>
        fixture.control.run(
          sql`UPDATE jobs SET payload = ${bounded} WHERE id = ${id}`,
        ),
      fixture.signal,
    );
    await expect(
      fixture.control.withWriteRetry(
        () =>
          fixture.control.run(
            sql`UPDATE jobs SET payload = ${JSON.stringify({ id: "x".repeat(4088) })} WHERE id = ${id}`,
          ),
        fixture.signal,
      ),
    ).rejects.toMatchObject({ code: "SQLITE_CONSTRAINT_CHECK" });
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select("payload")
        .where("id", "=", id)
        .executeTakeFirstOrThrow(),
    ).toEqual({ payload: bounded });
  } finally {
    await fixture.cleanup();
  }
});

test("enqueue derives payload scope and rejects conflicting caller metadata", async () => {
  const fixture = await makeJobFixture();
  try {
    const result = await fixture.jobs.enqueue(
      {
        kind: "suggest",
        idempotencyKey: "suggest",
        priority: 1,
        payload: {
          tenantId: "owner-1",
          chatKey,
          groupId: "group-1",
          targetKey: digest,
          sourceMessageId: "message-1",
          accessEpoch: 0,
          requestingDeviceId: "device-1",
        },
      },
      fixture.signal,
    );
    if (result.kind === "capacity_exhausted")
      throw new Error("Fixture queue is full");
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select("group_id")
        .where("id", "=", result.jobId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ group_id: "group-1" });
    await expect(
      fixture.jobs.enqueue(
        {
          kind: "window",
          idempotencyKey: "mismatch",
          priority: 1,
          tenantId: "another-owner",
          payload: {
            tenantId: "owner-1",
            chatKey,
            fromSeq: 1,
            throughSeq: 1,
            messageCount: 1,
            digest,
            uploadLockGeneration: 1,
          },
        },
        fixture.signal,
      ),
    ).rejects.toThrow("Job scope conflicts");
    await expect(
      fixture.jobs.enqueue(
        {
          kind: "suggest",
          idempotencyKey: "mismatch-group",
          priority: 1,
          groupId: "another-group",
          payload: {
            tenantId: "owner-1",
            chatKey,
            groupId: "group-1",
            targetKey: digest,
            sourceMessageId: "message-1",
            accessEpoch: 0,
            requestingDeviceId: "device-1",
          },
        },
        fixture.signal,
      ),
    ).rejects.toThrow("Job scope conflicts");
    expect(
      (await fixture.control.db.selectFrom("jobs").select("id").execute())
        .length,
    ).toBe(1);
  } finally {
    await fixture.cleanup();
  }
});
