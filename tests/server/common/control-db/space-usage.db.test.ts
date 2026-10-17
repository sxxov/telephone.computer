import { expect, test } from "bun:test";
import {
  GROUP,
  NOW,
  OCTOBER,
  makeUsageWorld,
} from "../../../support/space-usage-fixture";

// A Space's monthly message quota and import gift (BP-03, C134): work reserves its messages when it is enqueued and
// settles them when its window commits; the reservation is what is left, never more, and work already accepted is
// never dropped. History reserves no more than the gift and its share of the quota (BP-04), so the rest of the
// quota stays for live windows.

test("a live window reserves its messages, and a Space with none left refuses until its period ends", async () => {
  const world = await makeUsageWorld({ monthly: 100, gift: false });
  try {
    const first = await world.enqueue(60);
    expect(first.result).toMatchObject({ kind: "enqueued" });
    expect((await world.usage()).reservations).toEqual([
      {
        owner: first.jobId,
        kind: "job",
        start: OCTOBER.start,
        gift: 0,
        quota: 60,
      },
    ]);
    // The period's row holds the entitlement's quota and nothing committed.
    expect((await world.usage()).periods).toEqual([
      {
        start: OCTOBER.start,
        end: OCTOBER.end,
        quota: 100,
        live: 0,
        history: 0,
        giftUsed: 0,
        notified: 3,
      },
    ]);
    expect((await world.enqueue(30)).result.kind).toBe("enqueued");
    // Ten are left: a window of thirty reserves them, since work does not wait for a whole window to fit.
    expect((await world.enqueue(30)).result.kind).toBe("enqueued");
    expect((await world.usage()).reservedQuota).toBe(100);
    const jobs = await world.control.db
      .selectFrom("jobs")
      .select("id")
      .execute();
    expect(jobs).toHaveLength(3);

    // Nothing is left: the refusal names the end of the period, and no job or reservation is made.
    const refused = await world.enqueue(5);
    expect(refused.result).toEqual({
      kind: "quota_exhausted",
      resetsAt: OCTOBER.end,
    });
    expect(
      await world.control.db.selectFrom("jobs").select("id").execute(),
    ).toHaveLength(3);
    expect((await world.usage()).reservedQuota).toBe(100);

    // Asking again for a window already enqueued is not new work: it answers with its job, refused or not.
    const again = await world.enqueue(60, NOW, first.window);
    expect(again.result).toEqual({
      kind: "existing",
      jobId: first.result.kind === "enqueued" ? first.result.jobId : "",
    });
    expect((await world.usage()).reservedQuota).toBe(100);
  } finally {
    await world.cleanup();
  }
});

test("settling a window turns its reservation into committed messages once, whatever replays it", async () => {
  const world = await makeUsageWorld({ monthly: 100, gift: false });
  try {
    const queued = await world.enqueue(40);
    const window = {
      owner: queued.jobId,
      jobId: queued.jobId,
      windowKey: queued.window.digest,
      history: false,
      messages: 40,
    };
    await world.settleWindow(window);
    const settled = await world.usage();
    expect(settled.periods[0]).toMatchObject({
      live: 40,
      history: 0,
      giftUsed: 0,
    });
    // A job's reservation is spent with its window.
    expect(settled.reservations).toEqual([]);
    expect(settled.commits).toEqual([
      {
        job_id: queued.jobId,
        window_key: queued.window.digest,
        history: 0,
        messages: 40,
        period_start: OCTOBER.start,
      },
    ]);
    // The commit replayed (this attempt again, or the next): the usage record is there, so nothing counts twice.
    await world.settleWindow(window);
    await world.settleWindow({ ...window, now: NOW + 1_000 });
    expect(await world.usage()).toEqual(settled);

    // Sixty are left, as committed and reserved agree.
    expect((await world.enqueue(60)).result.kind).toBe("enqueued");
    expect((await world.enqueue(1)).result.kind).toBe("quota_exhausted");
  } finally {
    await world.cleanup();
  }
});

test("a window that commits past its reservation counts in full, and the Space then refuses new work", async () => {
  const world = await makeUsageWorld({ monthly: 100, gift: false });
  try {
    // Only a hundred are left for a window of a hundred and fifty, so it reserves them all.
    const big = await world.enqueue(150);
    expect(big.result.kind).toBe("enqueued");
    expect((await world.usage()).reservedQuota).toBe(100);
    await world.settleWindow({
      owner: big.jobId,
      jobId: big.jobId,
      windowKey: big.window.digest,
      history: false,
      messages: 150,
    });
    const usage = await world.usage();
    // Committed work is never refused: all 150 count, and 100 was reserved.
    expect(usage.periods[0]).toMatchObject({ live: 150 });
    expect(usage.reservations).toEqual([]);
    expect((await world.enqueue(1)).result).toMatchObject({
      kind: "quota_exhausted",
    });
  } finally {
    await world.cleanup();
  }
});

test("history spends the import gift first, then the quota, and live work never touches the gift", async () => {
  const world = await makeUsageWorld({ monthly: 100 });
  try {
    await world.setGift(120);
    const { result } = await world.startRun([50, 50, 50, 50]);
    if (result.kind !== "created") throw new Error(result.kind);
    // The run of 200 reserves the whole gift and 50 of the quota, history's half of the plan's 100.
    expect((await world.usage()).reservations).toEqual([
      {
        owner: result.runId,
        kind: "run",
        start: OCTOBER.start,
        gift: 120,
        quota: 50,
      },
    ]);
    // The other 50 of the quota are left for live windows; the gift is not theirs.
    expect((await world.enqueue(50)).result.kind).toBe("enqueued");
    expect((await world.enqueue(1)).result.kind).toBe("quota_exhausted");

    const windows = await world.control.db
      .selectFrom("history_run_windows")
      .select(["window_index", "digest", "message_count"])
      .where("history_run_id", "=", result.runId)
      .orderBy("window_index")
      .execute();
    const jobId = result.jobs[0]!.jobId;
    const settle = (index: number) =>
      world.settleWindow({
        owner: result.runId,
        jobId,
        windowKey: `${index}:${windows[index]!.digest}`,
        history: true,
        messages: windows[index]!.message_count,
      });
    const reserved = async () =>
      (await world.usage()).reservations.find((row) => row.kind === "run");
    await settle(0);
    await settle(1);
    expect(await reserved()).toMatchObject({ gift: 20, quota: 50 });
    expect((await world.usage()).periods[0]).toMatchObject({
      history: 100,
      giftUsed: 100,
    });
    // The third window takes the last 20 of the gift and 30 of the quota.
    await settle(2);
    expect(await reserved()).toMatchObject({ gift: 0, quota: 20 });
    // The fourth is past what the run reserved (it was the run's last, still inside history's share when it
    // started) and counts in full.
    await settle(3);
    expect(await reserved()).toMatchObject({ gift: 0, quota: 0 });
    const usage = await world.usage();
    expect(usage.periods[0]).toMatchObject({
      history: 200,
      live: 0,
      giftUsed: 120,
    });
    expect(usage.gift).toEqual({ total: 120, used: 120 });
    // The 50 reserved for live work are all that is held now.
    expect(usage.reservedQuota).toBe(50);
  } finally {
    await world.cleanup();
  }
});

test("a run takes the gift and history's share of the quota, and the next run waits while live work keeps the rest", async () => {
  const world = await makeUsageWorld({ monthly: 100 });
  try {
    await world.setGift(30);
    const first = await world.startRun([200]);
    expect(first.result.kind).toBe("created");
    // The whole run is accepted, though it is more than there is: it reserves the gift and half of the quota.
    expect((await world.usage()).reservations).toMatchObject([
      { kind: "run", gift: 30, quota: 50 },
    ]);
    // Half of the quota is the share history has: the next run waits, though the rest of the quota is not spent.
    expect((await world.startRun([10])).result).toEqual({
      kind: "history_paused",
      reason: "auto",
      resetsAt: OCTOBER.end,
    });
    // The refused run left nothing behind.
    expect(
      await world.control.db.selectFrom("history_runs").select("id").execute(),
    ).toHaveLength(1);
    expect((await world.usage()).reservations).toHaveLength(1);
    // The other half is live work's.
    expect((await world.enqueue(50)).result.kind).toBe("enqueued");
    expect((await world.enqueue(1)).result.kind).toBe("quota_exhausted");
    // With the whole quota held, a run is refused for want of messages, not as a pause.
    expect((await world.startRun([10])).result).toEqual({
      kind: "quota_exhausted",
      resetsAt: OCTOBER.end,
    });
  } finally {
    await world.cleanup();
  }
});

test("a Space made before the gift existed has none, and history spends its quota", async () => {
  const world = await makeUsageWorld({ monthly: 100, gift: false });
  try {
    expect((await world.usage()).gift).toBeNull();
    const { result } = await world.startRun([60, 60]);
    expect(result.kind).toBe("created");
    expect((await world.usage()).reservations).toMatchObject([
      { kind: "run", gift: 0, quota: 50 },
    ]);
    expect(
      await world.control.db
        .selectFrom("entitlements")
        .select("group_id")
        .where("group_id", "=", GROUP)
        .execute(),
    ).toHaveLength(1);
  } finally {
    await world.cleanup();
  }
});
