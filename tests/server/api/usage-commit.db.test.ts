import {
  calendarMonth,
  creditGift,
  ensureUsage,
  reserve,
} from "@server/common/control-db/queries/space-usage";
import { sweepUsage } from "@server/common/control-db/queries/space-usage-sweep";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  CHAT,
  TENANT,
  makeCommitFixture,
  windowOf,
  type CommitFixture,
} from "../../support/commit-fixture";
import {
  commitRequest,
  fakeExtraction,
  windowSources,
} from "../../support/commit-results";
import { usageOf } from "../../support/space-usage-fixture";

// The commit's control batch settles the window's messages against the funding Space's usage (BP-03, C134): the
// reserved part first, the gift before the quota for history, and once whatever replays the commit.

const signal = new AbortController().signal;
const GROUP = "group-1";

function resultsFor(window: r<ReturnType<typeof windowOf>>) {
  return fakeExtraction(window, windowSources(window), "usage");
}

/** The Space `group-1`: an entitlement with `monthly` messages, optionally the gift, and its period's row. */
async function fundSpace(
  fixture: CommitFixture,
  monthly: number,
  gift?: number,
) {
  const now = fixture.clock.now();
  await fixture.control.batch([
    sql`INSERT INTO entitlements (group_id, grant_id, active, activated_at, plan, seats, monthly_messages)
      VALUES (${GROUP}, 'grant-1', 1, 1, 'personal', 1, ${monthly})`,
    ...(gift === undefined
      ? []
      : [
          creditGift(GROUP, now),
          sql`UPDATE space_gifts SET total = ${gift} WHERE group_id = ${GROUP}`,
        ]),
    ensureUsage(GROUP, calendarMonth(now), now, sql<boolean>`1`),
  ]);
}

/** Enqueues a window job the group funds, as the route does, and reserves its messages. */
async function fundedWindow(
  fixture: CommitFixture,
  window: r<ReturnType<typeof windowOf>>,
) {
  const enqueued = await fixture.jobs.enqueue(
    {
      kind: "window",
      idempotencyKey: `window-${window.digest}`,
      priority: 0,
      groupId: GROUP,
      payload: { tenantId: TENANT, ...window, uploadLockGeneration: 1 },
    },
    signal,
  );
  if (enqueued.kind !== "enqueued") throw new Error("Job not enqueued");
  const now = fixture.clock.now();
  await fixture.control.batch(
    reserve({
      owner: enqueued.jobId,
      kind: "job",
      group: GROUP,
      month: calendarMonth(now),
      history: false,
      messages: window.messageCount,
      now,
    }),
  );
  return fixture.claim(enqueued.jobId);
}

test("a committed window settles its reserved messages, and committing it again counts nothing", async () => {
  const fixture = await makeCommitFixture();
  try {
    await fundSpace(fixture, 100);
    const window = windowOf(1, 4);
    const lease = await fundedWindow(fixture, window);
    expect((await usageOf(fixture.control)).reservedQuota).toBe(4);
    const body = commitRequest(window, lease, resultsFor(window));
    expect(await fixture.commit(lease, body)).toEqual({ kind: "committed" });
    const settled = await usageOf(fixture.control);
    expect(settled.periods[0]).toMatchObject({
      live: 4,
      history: 0,
      quota: 100,
    });
    expect(settled.reservations).toEqual([]);
    expect(settled.commits).toMatchObject([
      { job_id: lease.jobId, messages: 4, history: 0 },
    ]);
    // The job is done, so a second commit finds its lease gone and changes nothing.
    expect(await fixture.commit(lease, body)).toEqual({ kind: "lost" });
    expect(await usageOf(fixture.control)).toEqual(settled);
  } finally {
    await fixture.cleanup();
  }
});

test("a job no Space funds, and a Space whose entitlement is gone, count nothing and still commit", async () => {
  const fixture = await makeCommitFixture();
  try {
    // The fixture's jobs carry no funding group.
    const window = windowOf(1, 4);
    const lease = await fixture.leasedWindow(window);
    expect(
      await fixture.commit(
        lease,
        commitRequest(window, lease, resultsFor(window)),
      ),
    ).toEqual({ kind: "committed" });
    expect((await usageOf(fixture.control)).periods).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

test("a history job's windows settle the gift first, one window at a time, and the run's leftovers are given back when it ends", async () => {
  const fixture = await makeCommitFixture();
  try {
    await fundSpace(fixture, 100, 6);
    const first = windowOf(1, 4);
    const second = windowOf(5, 4);
    await fixture.historyRun("run-1", [first, second]);
    const now = fixture.clock.now();
    const enqueued = await fixture.jobs.enqueue(
      {
        kind: "history",
        idempotencyKey: "history-usage",
        priority: 1,
        groupId: GROUP,
        payload: {
          tenantId: TENANT,
          chatKey: CHAT,
          historyRunId: "run-1",
          fromWindow: 0,
          throughWindow: 1,
          uploadLockGeneration: 1,
        },
      },
      signal,
    );
    if (enqueued.kind !== "enqueued") throw new Error("History not enqueued");
    // The run reserves its eight messages: the gift of six, then two of the quota.
    await fixture.control.batch(
      reserve({
        owner: "run-1",
        kind: "run",
        group: GROUP,
        month: calendarMonth(now),
        history: true,
        messages: 8,
        now,
      }),
    );
    expect((await usageOf(fixture.control)).reservations).toEqual([
      {
        owner: "run-1",
        kind: "run",
        start: calendarMonth(now).start,
        gift: 6,
        quota: 2,
      },
    ]);
    const lease = await fixture.claim(enqueued.jobId);
    const progress = {
      windowsTotal: 2,
      windowsCommitted: 1,
      messagesProcessed: 4,
      lastWindowRef: "0",
    };
    expect(
      await fixture.commit(
        lease,
        commitRequest(first, lease, { ...resultsFor(first), progress }),
      ),
    ).toEqual({ kind: "committed" });
    expect((await usageOf(fixture.control)).periods[0]).toMatchObject({
      history: 4,
      giftUsed: 4,
    });
    expect(
      await fixture.commit(
        lease,
        commitRequest(second, lease, resultsFor(second)),
      ),
    ).toEqual({ kind: "committed" });
    const done = await usageOf(fixture.control);
    expect(done.periods[0]).toMatchObject({ history: 8, live: 0, giftUsed: 6 });
    expect(done.gift).toEqual({ total: 6, used: 6 });
    // The two windows settled the run's whole reservation; the run is done and its empty row is swept.
    expect(done.reservations).toEqual([
      {
        owner: "run-1",
        kind: "run",
        start: calendarMonth(now).start,
        gift: 0,
        quota: 0,
      },
    ]);
    expect(await sweepUsage(fixture.control, { now }, signal)).toEqual({
      released: 1,
      pruned: 0,
    });
    expect((await usageOf(fixture.control)).reservations).toEqual([]);
    expect(done.commits.map((commit) => commit.messages)).toEqual([4, 4]);
  } finally {
    await fixture.cleanup();
  }
});
