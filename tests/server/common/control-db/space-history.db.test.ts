import { createMachineQueries } from "@server/common/control-db/queries/machines";
import {
  controlSpaceHistory,
  readSpaceUsage,
  type HistoryAction,
} from "@server/common/control-db/queries/space-history";
import { assignmentOrder } from "@server/common/jobs/assignment-order";
import { sql } from "kysely";
import { expect, test } from "bun:test";
import { headOf } from "../../../support/change-feed";
import {
  GROUP,
  NOVEMBER,
  NOW,
  TENANT,
  makeUsageWorld,
  signal,
} from "../../../support/space-usage-fixture";

// A Space's history pauses itself at the import gift plus its share of the period's messages, and the owner can
// continue it for the rest of the period; a member can pause and resume their own history (BP-04, C134). History's
// pause sits beside the history runs': the usage decides it, and queued history waits (no machine), a running job
// yields after its window, and a new run is refused, while live windows go on.

type Made = Awaited<ReturnType<typeof makeUsageWorld>>;
type World = Readonly<
  Pick<
    Made,
    | "control"
    | "jobs"
    | "startRun"
    | "enqueue"
    | "settleWindow"
    | "usage"
    | "entries"
    | "setTerms"
  >
> & {
  readonly clock: {
    readonly now: () => number;
    readonly advance: (ms: number) => void;
  };
};
const OTHER = "member-1";

async function world(terms: r<{ monthly: number; gift?: number }>) {
  const made = await makeUsageWorld({ monthly: terms.monthly });
  // The harness clock starts in 1970; the jobs' gate reads the Space's period at the clock's time.
  made.clock.advance(NOW - made.clock.now());
  await made.setGift(terms.gift ?? 0);
  await made.control.run(
    sql`UPDATE group_members SET role = 'owner' WHERE group_id = ${GROUP} AND tenant_id = ${TENANT}`,
  );
  await made.control.run(
    sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at) VALUES (${GROUP}, ${OTHER}, 'member', 2)`,
  );
  await made.control.run(
    made.control.db.insertInto("worker_machines").values(
      Array.from({ length: 2 }, (_, index) => ({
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
  return made;
}

function machines(made: World) {
  return createMachineQueries(made.control, assignmentOrder(2));
}

/** The jobs the machine manager could give a machine now. */
async function assignable(made: World) {
  return (await machines(made).assignable(made.clock.now(), 64)).map(
    (row) => row.id,
  );
}

function usageOf(made: World, actor = TENANT, now = NOW) {
  return readSpaceUsage(made.control, { actor, groupId: GROUP, now });
}

async function stateOf(made: World, actor = TENANT, now = NOW) {
  const result = await usageOf(made, actor, now);
  if (result.kind !== "usage") throw new Error(result.kind);
  return result.usage.historyState;
}

function control(made: World, action: HistoryAction, actor = TENANT) {
  return controlSpaceHistory(
    made.control,
    { actor, groupId: GROUP, action, now: NOW },
    signal,
  );
}

/** Starts a run of windows of `size` messages and gives back what settling its windows needs. */
async function startRun(made: World, size: number, count: number) {
  const { result } = await made.startRun(Array<number>(count).fill(size));
  if (result.kind !== "created") throw new Error(result.kind);
  const windows = await made.control.db
    .selectFrom("history_run_windows")
    .select(["window_index", "digest", "message_count"])
    .where("history_run_id", "=", result.runId)
    .orderBy("window_index")
    .execute();
  const jobId = result.jobs[0]!.jobId;
  return {
    runId: result.runId,
    jobId,
    settle: (index: number) =>
      made.settleWindow({
        owner: result.runId,
        jobId,
        windowKey: `${index}:${windows[index]!.digest}`,
        history: true,
        messages: windows[index]!.message_count,
      }),
  };
}

/** A machine for the job, and its lease: what a worker has while it runs the job. */
async function lease(made: World, jobId: string) {
  const assigned = await machines(made).assign(jobId, made.clock.now(), signal);
  if (assigned.kind !== "assigned") throw new Error(assigned.kind);
  const claimed = await made.jobs.claimById(
    { jobId, machineId: assigned.machineId, leaseMs: 100 },
    signal,
  );
  if (claimed.kind !== "claimed") throw new Error(claimed.kind);
  return {
    jobId,
    owner: assigned.machineId,
    leaseGeneration: claimed.job.lease_generation,
  };
}

const beat = (made: World, held: r<Awaited<ReturnType<typeof lease>>>) =>
  made.jobs.heartbeat({ ...held, leaseMs: 100 }, signal);

/** The feed's head: it moves each time the member is told, though the entry for the Space is only one. */
const feed = (made: World) => headOf(made.control, TENANT);

test("history pauses itself at the gift plus its share of the quota: its job yields after its window, queued history and new runs wait, live windows go on, and a continue lets it use the rest", async () => {
  const made = await world({ monthly: 100, gift: 30 });
  try {
    // 120 messages in six windows: the run reserves the gift (30) and half the quota (50), 80 of the 120.
    const run = await startRun(made, 20, 6);
    expect(await stateOf(made)).toBe("running");
    expect(await assignable(made)).toEqual([run.jobId]);
    const held = await lease(made, run.jobId);
    expect(await beat(made, held)).toEqual({ kind: "ok" });

    // The gift (30) and 10 of the quota: history has spent 10 of its 50.
    await run.settle(0);
    await run.settle(1);
    expect(await stateOf(made)).toBe("running");
    expect(await beat(made, held)).toEqual({ kind: "ok" });
    await run.settle(2);
    expect(await beat(made, held)).toEqual({ kind: "ok" });
    const before = await feed(made);
    // The fourth window spends the last of history's 50: the Space pauses it.
    await run.settle(3);
    expect(await stateOf(made)).toBe("auto_paused");
    expect(await beat(made, held)).toEqual({ kind: "yield" });
    // The members were told when the run reserved all of history's share; spending it changes nothing more.
    expect(await feed(made)).toBe(before);
    expect(await made.entries()).toContainEqual({
      kind: "group_usage",
      groupId: GROUP,
    });
    expect((await made.usage()).periods[0]?.notified).toBe(2);
    // The yield requeues the job from its checkpoint; no machine takes it while the Space has it paused.
    expect(await made.jobs.yield(held, signal)).toEqual({ kind: "ok" });
    await made.control.run(
      sql`UPDATE worker_machines SET state = 'idle', job_id = NULL WHERE state IN ('assigned', 'running')`,
    );
    expect(await assignable(made)).toEqual([]);

    // A new history run waits; the live windows keep the other half of the quota.
    expect((await made.startRun([10])).result).toEqual({
      kind: "history_paused",
      reason: "auto",
      resetsAt: NOVEMBER.start,
    });
    const live = await made.enqueue(30);
    expect(live.result.kind).toBe("enqueued");
    expect(await assignable(made)).toEqual([live.jobId]);

    // The owner continues: history may use the rest of the period, the job has a machine again and the
    // members' feeds are told once.
    const told = await feed(made);
    const continued = await control(made, "continue");
    expect(continued).toMatchObject({
      kind: "usage",
      usage: { historyState: "running", continued: true, canContinue: true },
    });
    expect(await assignable(made)).toEqual(
      expect.arrayContaining([run.jobId, live.jobId]),
    );
    expect(await feed(made)).toBe(told + 1);
    expect((await made.usage()).periods[0]?.notified).toBe(3);
  } finally {
    await made.cleanup();
  }
});

test("a continue is the owner's or an admin's, once, and lasts the period only", async () => {
  const made = await world({ monthly: 100, gift: 0 });
  try {
    const run = await startRun(made, 50, 2);
    await run.settle(0);
    expect(await stateOf(made)).toBe("auto_paused");
    // A member may not continue: nothing changes.
    expect(await control(made, "continue", OTHER)).toEqual({
      kind: "not_authorized",
    });
    expect(await stateOf(made)).toBe("auto_paused");
    expect(await control(made, "continue", "stranger")).toEqual({
      kind: "not_authorized",
    });
    await made.control.run(
      sql`UPDATE group_members SET role = 'admin' WHERE group_id = ${GROUP} AND tenant_id = ${OTHER}`,
    );
    expect(await control(made, "continue", OTHER)).toMatchObject({
      kind: "usage",
      usage: { historyState: "running", continued: true },
    });
    // Said again, it writes nothing and tells no one.
    const entries = await made.entries();
    expect(await control(made, "continue")).toMatchObject({
      kind: "usage",
      usage: { continued: true },
    });
    expect(await made.entries()).toEqual(entries);
    // Next period: a fresh count, and the continue does not carry over.
    expect(await usageOf(made, TENANT, NOVEMBER.start)).toMatchObject({
      kind: "usage",
      usage: {
        historyState: "running",
        continued: false,
        historyUsed: 0,
        quotaLeft: 100,
        historyLimit: 50,
      },
    });
  } finally {
    await made.cleanup();
  }
});

test("a member's pause is their own: new runs are refused and their queued history waits, others go on, and a resume or a repeat tells the member's feed only when it changed", async () => {
  const made = await world({ monthly: 1000, gift: 0 });
  try {
    const run = await startRun(made, 10, 3);
    const held = await lease(made, run.jobId);
    expect(await beat(made, held)).toEqual({ kind: "ok" });
    const before = await feed(made);

    expect(await control(made, "pause")).toMatchObject({
      kind: "usage",
      usage: { historyState: "manual_paused" },
    });
    expect(await feed(made)).toBe(before + 1);
    expect(await beat(made, held)).toEqual({ kind: "yield" });
    expect(await made.jobs.yield(held, signal)).toEqual({ kind: "ok" });
    await made.control.run(
      sql`UPDATE worker_machines SET state = 'idle', job_id = NULL WHERE state IN ('assigned', 'running')`,
    );
    expect(await assignable(made)).toEqual([]);
    expect((await made.startRun([10])).result).toEqual({
      kind: "history_paused",
      reason: "manual",
      resetsAt: NOVEMBER.start,
    });
    // The other member's history is not paused, and the Space's usage is the same for both.
    expect(await stateOf(made, OTHER)).toBe("running");
    // Paused again: nothing changes, nobody is told.
    expect(await control(made, "pause")).toMatchObject({ kind: "usage" });
    expect(await feed(made)).toBe(before + 1);

    expect(await control(made, "resume")).toMatchObject({
      kind: "usage",
      usage: { historyState: "running" },
    });
    expect(await feed(made)).toBe(before + 2);
    expect(await assignable(made)).toEqual([run.jobId]);
    expect((await made.startRun([10])).result.kind).toBe("created");
    // Resumed again: nothing changes.
    expect(await control(made, "resume")).toMatchObject({ kind: "usage" });
    expect(await feed(made)).toBe(before + 2);
    // Someone who is no member has no history to pause.
    expect(await control(made, "pause", "stranger")).toEqual({
      kind: "not_authorized",
    });
  } finally {
    await made.cleanup();
  }
});

test("a Space with no gift and no quota left is exhausted: its history waits, its runs are refused as quota_exhausted, and the next period starts again", async () => {
  const made = await world({ monthly: 100, gift: 0 });
  try {
    const run = await startRun(made, 30, 2);
    expect(await stateOf(made)).toBe("running");
    // Live work spends the other half (a pause is not exhaustion), then history spends its own.
    const live = await made.enqueue(50);
    if (live.result.kind !== "enqueued") throw new Error(live.result.kind);
    await made.settleWindow({
      owner: live.jobId,
      jobId: live.jobId,
      windowKey: live.window.digest,
      history: false,
      messages: 50,
    });
    await run.settle(0);
    expect(await stateOf(made)).toBe("running");
    await run.settle(1);
    const exhausted = await usageOf(made);
    expect(exhausted).toMatchObject({
      kind: "usage",
      usage: {
        historyState: "exhausted",
        quotaLeft: 0,
        quota: 100,
        liveUsed: 50,
        historyUsed: 60,
      },
    });
    expect((await made.startRun([10])).result).toEqual({
      kind: "quota_exhausted",
      resetsAt: NOVEMBER.start,
    });
    // The history job waits; the live window accepted before, which was never dropped, has its machine.
    expect(await assignable(made)).toEqual([live.jobId]);
    // The next period has all its messages again; nothing was lost.
    expect(await usageOf(made, TENANT, NOVEMBER.start)).toMatchObject({
      kind: "usage",
      usage: { historyState: "running", quotaLeft: 100 },
    });
  } finally {
    await made.cleanup();
  }
});

test("the usage read reports the figures and the member's rights, an upgrade raises history's share, and a stranger reads nothing", async () => {
  const made = await world({ monthly: 100, gift: 30 });
  try {
    const run = await startRun(made, 10, 6);
    for (const index of [0, 1, 2, 3, 4, 5]) await run.settle(index);
    // 60 history messages: the gift (30) and 30 of the quota.
    const owner = await usageOf(made);
    expect(owner).toEqual({
      kind: "usage",
      usage: {
        resetsAt: NOVEMBER.start,
        quota: 100,
        quotaLeft: 70,
        liveUsed: 0,
        historyUsed: 60,
        giftTotal: 30,
        giftLeft: 0,
        historyLimit: 50,
        continued: false,
        canContinue: true,
        historyState: "running",
      },
    });
    expect(await usageOf(made, OTHER)).toMatchObject({
      usage: { canContinue: false },
    });
    expect(await usageOf(made, "stranger")).toEqual({ kind: "not_authorized" });
    // History's share is half of the plan's messages: a smaller plan has less, and an upgrade gives more.
    await made.setTerms({ monthly: 60 });
    expect(await stateOf(made)).toBe("auto_paused");
    await made.setTerms({ monthly: 200 });
    expect(await usageOf(made)).toMatchObject({
      usage: { historyLimit: 100, quotaLeft: 170, historyState: "running" },
    });
  } finally {
    await made.cleanup();
  }
});
