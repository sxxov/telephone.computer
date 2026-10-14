import { createHistoryRunQueries } from "@server/common/control-db/queries/history-runs";
import {
  createHistoryStatusQueries,
  historyWindowDone,
} from "@server/common/control-db/queries/history-status";
import type { StartHistoryRun } from "@common/contracts/http/history";
import { HistoryPayload } from "@server/common/jobs/kinds";
import { digest } from "@server/common/platform/digest";
import { expect, test } from "bun:test";
import {
  fundHistoryChat,
  historyWindows,
  startHistoryRun,
} from "../../../support/history-fixture";
import { makeJobFixture } from "../../../support/job-fixture";
import { TEST_ORDER } from "../../../support/machine-manager-fixture";

type HistoryWindow = StartHistoryRun["windows"][number];

type Fixture = Readonly<
  Pick<
    Awaited<ReturnType<typeof makeJobFixture>>,
    "control" | "jobs" | "signal"
  >
> & { readonly clock: { readonly now: () => number } };

const TENANT = "owner-1";
const CHAT = digest("chat", "history-runs");
const DEVICE = "device-1";

function fund(fixture: Fixture, lockGeneration = 3) {
  return fundHistoryChat(fixture.control, {
    tenantId: TENANT,
    chatKey: CHAT,
    deviceId: DEVICE,
    groupId: "group-1",
    lockGeneration,
  });
}

function start(
  fixture: Fixture,
  windows: readonly HistoryWindow[],
  options: r<{ maxMessages?: number; liveQueueReserve?: number }> = {},
) {
  return startHistoryRun(fixture.control, fixture.jobs, {
    tenantId: TENANT,
    chatKey: CHAT,
    deviceId: DEVICE,
    windows,
    now: fixture.clock.now(),
    discovered: 2_000,
    fetched: 1_500,
    ...options,
  });
}

async function runJobs(fixture: Fixture) {
  const rows = await fixture.control.db
    .selectFrom("jobs")
    .select(["id", "state", "group_id", "payload"])
    .where("kind", "=", "history")
    .execute();
  return rows
    .map((row) => ({
      ...row,
      payload: HistoryPayload.assert(JSON.parse(row.payload)),
    }))
    .sort((a, b) => a.payload.fromWindow - b.payload.fromWindow);
}

test("a run stores its windows and jobs in one batch; the same plan returns it under the device's newer lock", async () => {
  const fixture = await makeJobFixture();
  try {
    await fund(fixture);
    const windows = historyWindows(CHAT, 130, 10);
    const created = await start(fixture, windows);
    if (created.kind !== "created") throw new Error(created.kind);
    expect(
      created.jobs.map((job) => [job.fromWindow, job.throughWindow]),
    ).toEqual([
      [0, 63],
      [64, 127],
      [128, 129],
    ]);
    expect(
      await fixture.control.db
        .selectFrom("history_runs")
        .select([
          "id",
          "state",
          "windows_total",
          "windows_committed",
          "discovered_messages",
          "fetched_messages",
        ])
        .execute(),
    ).toEqual([
      {
        id: created.runId,
        state: "active",
        windows_total: 130,
        windows_committed: 0,
        discovered_messages: 2_000,
        fetched_messages: 1_500,
      },
    ]);
    expect(
      await createHistoryStatusQueries(fixture.control, TEST_ORDER).windows(
        created.runId,
        64,
        66,
      ),
    ).toEqual(
      windows.slice(64, 67).map((window, index) => ({
        window_index: 64 + index,
        from_seq: window.fromSeq,
        through_seq: window.throughSeq,
        message_count: window.messageCount,
        digest: window.digest,
      })),
    );
    const jobs = await runJobs(fixture);
    expect(jobs.map((job) => [job.id, job.state, job.group_id])).toEqual(
      created.jobs.map((job) => [job.jobId, "queued", "group-1"]),
    );
    expect(jobs.every((job) => job.payload.uploadLockGeneration === 3)).toBe(
      true,
    );
    // The device lost the lock and holds it again: the same plan moves the jobs to the new generation.
    await fund(fixture, 4);
    const again = await start(fixture, windows);
    expect(again).toEqual({ ...created, kind: "existing" });
    expect(
      (await runJobs(fixture)).map((job) => job.payload.uploadLockGeneration),
    ).toEqual([4, 4, 4]);
    // A message budget ends a job before the window that would pass it; a large window is a job of its own.
    const budgeted = await start(
      fixture,
      [
        ...historyWindows(CHAT, 3, 10, 10_000),
        ...historyWindows(CHAT, 1, 50, 20_000),
      ],
      { maxMessages: 25 },
    );
    if (budgeted.kind !== "created") throw new Error(budgeted.kind);
    expect(
      budgeted.jobs.map((job) => [job.fromWindow, job.throughWindow]),
    ).toEqual([
      [0, 1],
      [2, 2],
      [3, 3],
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("without the lock or a funding group nothing starts, and a run that does not fit the queue is refused whole", async () => {
  const fixture = await makeJobFixture({ maxQueuedJobs: 4 });
  try {
    const windows = historyWindows(CHAT, 200, 5);
    expect((await start(fixture, windows)).kind).toBe("not_entitled");
    await fund(fixture);
    await fixture.control.run(fixture.control.db.deleteFrom("upload_locks"));
    expect((await start(fixture, windows)).kind).toBe("upload_lock_required");
    await fund(fixture);
    // Four jobs fit, but not five: nothing is created.
    expect((await start(fixture, historyWindows(CHAT, 257, 5))).kind).toBe(
      "capacity_exhausted",
    );
    expect(
      await fixture.control.db.selectFrom("history_runs").selectAll().execute(),
    ).toEqual([]);
    expect(
      await fixture.control.db
        .selectFrom("history_run_windows")
        .selectAll()
        .execute(),
    ).toEqual([]);
    expect(
      await fixture.control.db.selectFrom("jobs").selectAll().execute(),
    ).toEqual([]);
    expect((await start(fixture, historyWindows(CHAT, 256, 5))).kind).toBe(
      "created",
    );
  } finally {
    await fixture.cleanup();
  }
});

test("status reports each run's coverage, cost and queue position, newest first, a page at a time", async () => {
  const fixture = await makeJobFixture();
  try {
    await fund(fixture);
    const older = await start(fixture, historyWindows(CHAT, 70, 10));
    fixture.clock.advance(10);
    const newer = await start(fixture, historyWindows(CHAT, 3, 4, 5_000));
    if (older.kind !== "created" || newer.kind !== "created")
      throw new Error("Runs not created");
    const now = fixture.clock.now();
    // Two windows committed (one of them twice: a replay), one unavailable.
    await fixture.control.batch([
      ...historyWindowDone(fixture.control, {
        runId: older.runId,
        windowIndex: 0,
        outcome: "committed",
        now,
      }),
      ...historyWindowDone(fixture.control, {
        runId: older.runId,
        windowIndex: 1,
        outcome: "committed",
        now,
      }),
      ...historyWindowDone(fixture.control, {
        runId: older.runId,
        windowIndex: 1,
        outcome: "committed",
        now,
      }),
      ...historyWindowDone(fixture.control, {
        runId: older.runId,
        windowIndex: 2,
        outcome: "unavailable",
        now,
      }),
    ]);
    // The second job failed for good: its six windows are failed coverage.
    await fixture.control.run(
      fixture.control.db
        .updateTable("jobs")
        .set({ state: "failed_final" })
        .where("id", "=", older.jobs[1]!.jobId),
    );
    await fixture.control.run(
      fixture.control.db.insertInto("usage_ledger").values(
        [1, 2].map((attempt) => ({
          job_id: older.jobs[0]!.jobId,
          group_id: "group-1",
          tenant_id: TENANT,
          task: "extract_window",
          model: "fake-model",
          input_tokens: 10,
          output_tokens: 5,
          reasoning_tokens: 0,
          cached_tokens: 0,
          cost_micros: 7 * attempt,
          usage_known: 1,
          reserved_cost_micros: 0,
          attempt,
          created_at: now,
        })),
      ),
    );
    const status = createHistoryStatusQueries(fixture.control, TEST_ORDER);
    const page = await status.status({
      tenantId: TENANT,
      chatKey: CHAT,
      limit: 1,
    });
    expect(page).toEqual({
      runs: [
        {
          runId: newer.runId,
          state: "active",
          windowsTotal: 3,
          windowsCommitted: 0,
          coverage: {
            discovered: 2_000,
            fetched: 1_500,
            processed: 0,
            failed: 0,
            unavailable: 0,
          },
          costMicros: 0,
          costKnown: true,
          // Behind the older run's first job, queued before it.
          nextJob: { jobId: newer.jobs[0]!.jobId, queuePosition: 2 },
        },
      ],
      next: newer.runId,
    });
    expect(
      await status.status({
        tenantId: TENANT,
        chatKey: CHAT,
        limit: 1,
        before: newer.runId,
      }),
    ).toEqual({
      runs: [
        {
          runId: older.runId,
          state: "active",
          windowsTotal: 70,
          windowsCommitted: 2,
          coverage: {
            discovered: 2_000,
            fetched: 1_500,
            processed: 20,
            failed: 60,
            unavailable: 10,
          },
          costMicros: 21,
          costKnown: true,
          nextJob: { jobId: older.jobs[0]!.jobId, queuePosition: 1 },
        },
      ],
    });
    expect(
      await status.status({
        tenantId: "someone-else",
        chatKey: CHAT,
        limit: 5,
      }),
    ).toEqual({ runs: [] });
  } finally {
    await fixture.cleanup();
  }
});

test("pause, resume and cancel follow the run's state, and cancel cancels its queued jobs", async () => {
  const fixture = await makeJobFixture();
  try {
    await fund(fixture);
    const run = await start(fixture, historyWindows(CHAT, 130, 5));
    if (run.kind !== "created") throw new Error(run.kind);
    const queries = createHistoryRunQueries(fixture.control);
    const control = (
      action: "pause" | "resume" | "cancel",
      tenantId = TENANT,
    ) =>
      queries.control(
        { tenantId, runId: run.runId, action, now: fixture.clock.now() },
        fixture.signal,
      );
    expect(await control("pause", "someone-else")).toEqual({
      kind: "not_found",
    });
    expect(await control("pause")).toEqual({
      kind: "updated",
      state: "paused",
    });
    expect(await control("pause")).toEqual({
      kind: "updated",
      state: "paused",
    });
    expect(await control("resume")).toEqual({
      kind: "updated",
      state: "active",
    });
    // A leased job keeps its lease; it yields after its window. Queued ones are cancelled now.
    await fixture.control.run(
      fixture.control.db
        .updateTable("jobs")
        .set({ state: "leased" })
        .where("id", "=", run.jobs[0]!.jobId),
    );
    expect(await control("cancel")).toEqual({
      kind: "updated",
      state: "cancelled",
    });
    expect((await runJobs(fixture)).map((job) => job.state)).toEqual([
      "leased",
      "cancelled",
      "cancelled",
    ]);
    expect(await control("resume")).toEqual({
      kind: "run_ended",
      state: "cancelled",
    });
    expect(await control("cancel")).toEqual({
      kind: "updated",
      state: "cancelled",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("history runs leave the live reserve of the queue, so live windows are admitted however much history waits", async () => {
  const fixture = await makeJobFixture({ maxQueuedJobs: 10 });
  try {
    await fund(fixture);
    // One job per run; history may hold 10 − 4 queued (or leased) jobs, live work the rest.
    const starts = [];
    for (let run = 0; run < 8; run++)
      starts.push(
        (
          await start(fixture, historyWindows(CHAT, 64, 5, 1 + run * 1_000), {
            liveQueueReserve: 4,
          })
        ).kind,
      );
    expect(starts).toEqual([
      ...Array<string>(6).fill("created"),
      "capacity_exhausted",
      "capacity_exhausted",
    ]);
    // A leased history job may return to the queue, so it still counts against history's share.
    const [first] = await runJobs(fixture);
    await fixture.control.run(
      fixture.control.db
        .updateTable("jobs")
        .set({ state: "leased" })
        .where("id", "=", first!.id),
    );
    expect(
      (
        await start(fixture, historyWindows(CHAT, 64, 5, 9_000), {
          liveQueueReserve: 4,
        })
      ).kind,
    ).toBe("capacity_exhausted");
    const live = await fixture.jobs.enqueueMany(
      Array.from({ length: 5 }, (_, index) => ({
        kind: "window" as const,
        idempotencyKey: `live-${index}`,
        priority: 0,
        payload: {
          tenantId: TENANT,
          chatKey: CHAT,
          fromSeq: 100_000 + index,
          throughSeq: 100_000 + index,
          messageCount: 1,
          digest: digest("live", index),
          uploadLockGeneration: 3,
        },
      })),
      fixture.signal,
    );
    // The reserve's four slots plus the leased job's: live windows fill the queue, not history.
    expect(live.map((result) => result.kind)).toEqual([
      "enqueued",
      "enqueued",
      "enqueued",
      "enqueued",
      "enqueued",
    ]);
  } finally {
    await fixture.cleanup();
  }
});
