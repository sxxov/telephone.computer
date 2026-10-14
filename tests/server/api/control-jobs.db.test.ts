import type { ControlHandler } from "@server/api/schedulers/control-jobs";
import type { Job } from "@server/common/control-db/queries/jobs";
import type { ControlKind } from "@server/common/jobs/kinds";
import { AppError } from "@server/common/platform/errors";
import { expect, test } from "bun:test";
import { makeJobFixture } from "../../support/job-fixture";
import {
  cleanupJobRunner,
  makeJobLogEvents,
  makeJobRunner,
  nextJobEvent,
} from "../../support/job-runner";

test("control runner consumes only registered kinds and local enqueue wakes it", async () => {
  const enqueued = new EventTarget();
  const completed = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const fixture = await makeJobFixture({
    onEnqueued: () => enqueued.dispatchEvent(new Event("enqueued")),
  });
  const seen: string[] = [];
  const handlers = new Map<ControlKind, ControlHandler>([
    [
      "apply_outbox",
      async (job) => {
        seen.push(job.kind);
        completed.resolve();
        await release.promise;
        return { kind: "complete", resultSummary: { processedCount: 1 } };
      },
    ],
  ]);
  const { runner } = makeJobRunner(
    fixture.jobs,
    fixture.clock,
    fixture.logger,
    handlers,
    {},
    enqueued,
  );
  try {
    await runner.kick();
    await fixture.jobs.enqueue(
      {
        kind: "provision_tenant",
        idempotencyKey: "unregistered",
        priority: 0,
        payload: { tenantId: "owner-1" },
      },
      fixture.signal,
    );
    await fixture.jobs.enqueue(
      {
        kind: "window",
        idempotencyKey: "worker",
        priority: 0,
        payload: {
          tenantId: "owner-1",
          chatKey: "a".repeat(64),
          fromSeq: 0,
          throughSeq: 0,
          messageCount: 1,
          digest: "b".repeat(64),
          uploadLockGeneration: 0,
        },
      },
      fixture.signal,
    );
    await fixture.jobs.enqueue(
      {
        kind: "apply_outbox",
        idempotencyKey: "registered",
        priority: 0,
        payload: { tenantId: "owner-1" },
      },
      fixture.signal,
    );
    await completed.promise;
    expect(seen).toEqual(["apply_outbox"]);
    release.resolve();
    await runner.stop();
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["idempotency_key", "state"])
        .orderBy("idempotency_key")
        .execute(),
    ).toEqual([
      { idempotency_key: "registered", state: "succeeded" },
      { idempotency_key: "unregistered", state: "queued" },
      { idempotency_key: "worker", state: "queued" },
    ]);
  } finally {
    release.resolve();
    await cleanupJobRunner(runner, fixture.cleanup);
  }
});

test("control handlers respect the injected concurrency bound", async () => {
  const fixture = await makeJobFixture();
  const twoStarted = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let active = 0;
  let maximum = 0;
  let started = 0;
  const handlers = new Map<ControlKind, ControlHandler>([
    [
      "migrate_tenant",
      async () => {
        active += 1;
        started += 1;
        maximum = Math.max(maximum, active);
        if (active === 2) twoStarted.resolve();
        await release.promise;
        active -= 1;
        return { kind: "complete", resultSummary: {} };
      },
    ],
  ]);
  const { runner } = makeJobRunner(
    fixture.jobs,
    fixture.clock,
    fixture.logger,
    handlers,
    { concurrency: 2 },
  );
  try {
    for (let index = 0; index < 4; index++)
      await fixture.jobs.enqueue(
        {
          kind: "migrate_tenant",
          idempotencyKey: `bounded-${index}`,
          priority: 0,
          payload: { tenantId: `owner-${index + 1}`, targetVersion: index + 1 },
        },
        fixture.signal,
      );
    await runner.kick();
    await twoStarted.promise;
    expect(started).toBe(2);
    expect(maximum).toBe(2);
    const stopping = runner.stop();
    release.resolve();
    await stopping;
    expect(active).toBe(0);
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select("state")
        .where("state", "=", "queued")
        .execute(),
    ).toHaveLength(2);
  } finally {
    release.resolve();
    await cleanupJobRunner(runner, fixture.cleanup);
  }
});

test("a failed handler retries only when its due tick arrives", async () => {
  const logs = makeJobLogEvents();
  const fixture = await makeJobFixture({
    random: () => 0.5,
    onLog: logs.onLog,
  });
  const retried = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const failed = nextJobEvent(logs.events, "job.fail");
  let attempts = 0;
  await fixture.jobs.enqueue(
    {
      kind: "apply_outbox",
      idempotencyKey: "retry",
      priority: 0,
      payload: { tenantId: "owner-1" },
    },
    fixture.signal,
  );
  const handlers = new Map<ControlKind, ControlHandler>([
    [
      "apply_outbox",
      async () => {
        attempts += 1;
        if (attempts === 1) {
          const error = new AppError("fabricated raw code with spaces", {});
          error.name = "fabricated raw error name with spaces";
          throw error;
        }
        retried.resolve();
        await release.promise;
        return { kind: "complete", resultSummary: { processedCount: 1 } };
      },
    ],
  ]);
  const { runner, ticks } = makeJobRunner(
    fixture.jobs,
    fixture.clock,
    fixture.logger,
    handlers,
  );
  try {
    await failed;
    expect(fixture.lines.join("")).not.toContain("fabricated raw");
    expect(fixture.lines.join("")).toContain('"code":"handler_failed"');
    await runner.kick();
    expect(attempts).toBe(1);
    fixture.clock.advance(1);
    ticks.dispatchEvent(new Event("tick"));
    await runner.kick();
    expect(attempts).toBe(1);
    fixture.clock.advance(1);
    ticks.dispatchEvent(new Event("tick"));
    await retried.promise;
    release.resolve();
    await runner.stop();
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "attempt"])
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "succeeded", attempt: 2 });
  } finally {
    release.resolve();
    await cleanupJobRunner(runner, fixture.cleanup);
  }
});

test("a yielding handler records its progress, requeues the job without spending an attempt and resumes from it", async () => {
  const fixture = await makeJobFixture();
  const done = Promise.withResolvers<void>();
  const seen: string[] = [];
  await fixture.jobs.enqueue(
    {
      kind: "embed_backfill",
      idempotencyKey: "pages",
      priority: 1,
      payload: { tenantId: "owner-1", model: "text-embedding-3-small" },
    },
    fixture.signal,
  );
  const handlers = new Map<ControlKind, ControlHandler>([
    [
      "embed_backfill",
      async (job) => {
        seen.push(job.progress);
        if (seen.length < 3)
          return {
            kind: "yield",
            progress: { lastId: `memory-${seen.length}` },
          };
        done.resolve();
        return { kind: "complete", resultSummary: { processedCount: 3 } };
      },
    ],
  ]);
  const { runner } = makeJobRunner(
    fixture.jobs,
    fixture.clock,
    fixture.logger,
    handlers,
  );
  try {
    await done.promise;
    await runner.stop();
    expect(seen).toEqual([
      "{}",
      JSON.stringify({ lastId: "memory-1" }),
      JSON.stringify({ lastId: "memory-2" }),
    ]);
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "attempt", "lease_generation", "progress"])
        .executeTakeFirstOrThrow(),
    ).toEqual({
      state: "succeeded",
      attempt: 1,
      lease_generation: 3,
      progress: JSON.stringify({ lastId: "memory-2" }),
    });
  } finally {
    done.resolve();
    await cleanupJobRunner(runner, fixture.cleanup);
  }
});

test("tick heartbeats renew an active lease with the injected clock", async () => {
  const logs = makeJobLogEvents();
  const fixture = await makeJobFixture({ onLog: logs.onLog });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const handlers = new Map<ControlKind, ControlHandler>([
    [
      "apply_outbox",
      async () => {
        started.resolve();
        await release.promise;
        return { kind: "complete", resultSummary: {} };
      },
    ],
  ]);
  await fixture.jobs.enqueue(
    {
      kind: "apply_outbox",
      idempotencyKey: "heartbeat",
      priority: 0,
      payload: { tenantId: "owner-1" },
    },
    fixture.signal,
  );
  const { runner, ticks } = makeJobRunner(
    fixture.jobs,
    fixture.clock,
    fixture.logger,
    handlers,
  );
  try {
    await started.promise;
    const renewed = nextJobEvent(logs.events, "job.heartbeat");
    fixture.clock.advance(50);
    ticks.dispatchEvent(new Event("tick"));
    await renewed;
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "lease_expires_at"])
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "leased", lease_expires_at: 1150 });
    release.resolve();
    await runner.stop();
  } finally {
    release.resolve();
    await cleanupJobRunner(runner, fixture.cleanup);
  }
});

test("lease loss aborts a handler and discards its domain effects", async () => {
  const fixture = await makeJobFixture();
  const started = Promise.withResolvers<r<Job>>();
  const aborted = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const handlers = new Map<ControlKind, ControlHandler>([
    [
      "apply_outbox",
      async (job, signal) => {
        signal.addEventListener("abort", () => aborted.resolve(), {
          once: true,
        });
        started.resolve(job);
        await release.promise;
        return {
          kind: "complete",
          resultSummary: {},
          effects: [
            fixture.control.db
              .updateTable("groups")
              .set({ access_epoch: 99 })
              .where("id", "=", "group-1")
              .compile(),
          ],
        };
      },
    ],
  ]);
  await fixture.jobs.enqueue(
    {
      kind: "apply_outbox",
      idempotencyKey: "lost",
      priority: 0,
      payload: { tenantId: "owner-1" },
    },
    fixture.signal,
  );
  const { runner, ticks } = makeJobRunner(
    fixture.jobs,
    fixture.clock,
    fixture.logger,
    handlers,
  );
  try {
    const job = await started.promise;
    fixture.clock.advance(100);
    await fixture.jobs.reap(fixture.clock.now(), fixture.signal);
    ticks.dispatchEvent(new Event("tick"));
    await aborted.promise;
    release.resolve();
    await runner.stop();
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
        .select(["state", "lease_generation"])
        .where("id", "=", job.id)
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "queued", lease_generation: 1 });
    expect(
      await fixture.control.db
        .selectFrom("job_lease_guards")
        .selectAll()
        .execute(),
    ).toEqual([]);
  } finally {
    release.resolve();
    await cleanupJobRunner(runner, fixture.cleanup);
  }
});

test("stop detaches events, aborts active handlers and awaits their settlement", async () => {
  const enqueued = new EventTarget();
  const fixture = await makeJobFixture({
    onEnqueued: () => enqueued.dispatchEvent(new Event("enqueued")),
  });
  const started = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let calls = 0;
  const handlers = new Map<ControlKind, ControlHandler>([
    [
      "apply_outbox",
      async (_job, signal) => {
        calls += 1;
        signal.addEventListener("abort", () => aborted.resolve(), {
          once: true,
        });
        started.resolve();
        await release.promise;
        return { kind: "complete", resultSummary: {} };
      },
    ],
  ]);
  const { runner, ticks } = makeJobRunner(
    fixture.jobs,
    fixture.clock,
    fixture.logger,
    handlers,
    {},
    enqueued,
  );
  try {
    await fixture.jobs.enqueue(
      {
        kind: "apply_outbox",
        idempotencyKey: "drain",
        priority: 0,
        payload: { tenantId: "owner-1" },
      },
      fixture.signal,
    );
    await started.promise;
    let stopped = false;
    const stopping = runner.stop().then(() => {
      stopped = true;
    });
    await aborted.promise;
    expect(stopped).toBe(false);
    await fixture.jobs.enqueue(
      {
        kind: "apply_outbox",
        idempotencyKey: "after-stop",
        priority: 0,
        payload: { tenantId: "owner-1" },
      },
      fixture.signal,
    );
    ticks.dispatchEvent(new Event("tick"));
    enqueued.dispatchEvent(new Event("enqueued"));
    await runner.kick();
    expect(calls).toBe(1);
    release.resolve();
    await stopping;
    expect(stopped).toBe(true);
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select("state")
        .where("idempotency_key", "=", "after-stop")
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "queued" });
  } finally {
    release.resolve();
    await cleanupJobRunner(runner, fixture.cleanup);
  }
});

test("a handler's requeue returns the job to the queue after its wait, its attempt given back", async () => {
  const enqueued = new EventTarget();
  const handled = Promise.withResolvers<void>();
  const fixture = await makeJobFixture({
    onEnqueued: () => enqueued.dispatchEvent(new Event("enqueued")),
  });
  const handlers = new Map<ControlKind, ControlHandler>([
    [
      "apply_outbox",
      () => {
        handled.resolve();
        return Promise.resolve({ kind: "requeue", retryAfterMs: 5_000 });
      },
    ],
  ]);
  const { runner } = makeJobRunner(
    fixture.jobs,
    fixture.clock,
    fixture.logger,
    handlers,
    {},
    enqueued,
  );
  try {
    await fixture.jobs.enqueue(
      {
        kind: "apply_outbox",
        idempotencyKey: "waits-for-migration",
        priority: 0,
        payload: { tenantId: "owner-1" },
      },
      fixture.signal,
    );
    await handled.promise;
    await runner.stop();
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "attempt", "run_after", "lease_owner"])
        .executeTakeFirstOrThrow(),
    ).toEqual({
      state: "queued",
      attempt: 0,
      run_after: fixture.clock.now() + 5_000,
      lease_owner: null,
    });
  } finally {
    await cleanupJobRunner(runner, fixture.cleanup);
  }
});
