import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { makeJobFixture } from "../../../support/job-fixture";
import { spawnJobClaimer } from "../../../support/job-process";

test("a killed claimer is reaped and replaced while its old completion loses all effects", async () => {
  const fixture = await makeJobFixture();
  const workers: ReturnType<typeof spawnJobClaimer>[] = [];
  const started = performance.now();
  const signal = AbortSignal.timeout(25_000);
  try {
    const enqueued = await fixture.jobs.enqueue(
      {
        kind: "migrate_tenant",
        idempotencyKey: "killed-claimer",
        priority: 0,
        payload: { tenantId: "owner-1", targetVersion: 2 },
      },
      signal,
    );
    if (enqueued.kind !== "enqueued")
      throw new Error("Recovery job must be new");
    const old = spawnJobClaimer(
      fixture.url,
      "claimer-0",
      "hold",
      fixture.clock.now(),
      signal,
    );
    workers.push(old);
    await old.ready;
    await old.child.stdin.write("start\n");
    const held = await old.waitForClaim();
    expect(held.jobId).toBe(enqueued.jobId);
    expect(held.startedAt).toBeLessThan(held.expiresAt);
    old.child.kill("SIGKILL");
    const killed = await old.exited;
    expect(killed.code).not.toBe(0);
    fixture.clock.set(held.expiresAt);
    const reaped = await fixture.jobs.reap(fixture.clock.now(), signal);
    expect(reaped).toMatchObject({ total: 1, requeued: 1, failedFinal: 0 });
    const replacement = spawnJobClaimer(
      fixture.url,
      "claimer-1",
      "drain",
      fixture.clock.now(),
      signal,
    );
    workers.push(replacement);
    await replacement.ready;
    await replacement.child.stdin.write("start\n");
    await replacement.child.stdin.end();
    const exit = await replacement.exited;
    expect(exit.code, exit.stdout).toBe(0);
    expect(exit.stderr).toBe("");
    const next = replacement.events.find(
      (event) => event.event === "job.process_claimed",
    );
    expect(next).toMatchObject({
      jobId: held.jobId,
      owner: "claimer-1",
      leaseGeneration: held.leaseGeneration + 1,
    });
    const stale = await fixture.jobs.complete(
      {
        jobId: held.jobId,
        owner: held.owner,
        leaseGeneration: held.leaseGeneration,
        resultSummary: { processedCount: 1 },
        effects: [
          fixture.control.db
            .updateTable("groups")
            .set({ access_epoch: 999 })
            .where("id", "=", "group-1")
            .compile(),
        ],
      },
      signal,
    );
    expect(stale).toEqual({ kind: "lost" });
    expect(
      await fixture.control.db
        .selectFrom("groups")
        .select("access_epoch")
        .where("id", "=", "group-1")
        .executeTakeFirstOrThrow(),
    ).toEqual({ access_epoch: 0 });
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "attempt", "lease_generation"])
        .where("id", "=", held.jobId)
        .executeTakeFirstOrThrow(),
    ).toEqual({
      state: "succeeded",
      attempt: 2,
      lease_generation: 2,
    });
    expect(
      await fixture.control.db
        .selectFrom("usage_ledger")
        .select(["job_id", "attempt"])
        .execute(),
    ).toEqual([{ job_id: held.jobId, attempt: 2 }]);
    expect(
      await fixture.control.db
        .selectFrom("job_lease_guards")
        .selectAll()
        .execute(),
    ).toEqual([]);
    createLogger({ service: "test", strict: true }).info(
      "job.kill_recovery_completed",
      {
        count: 1,
        durationMs: performance.now() - started,
      },
    );
  } finally {
    for (const worker of workers)
      if (worker.child.exitCode === null) worker.child.kill("SIGKILL");
    await Promise.allSettled(workers.map((worker) => worker.exited));
    await fixture.cleanup();
  }
}, 30_000);
