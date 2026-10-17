import { IMPORT_GIFT_PER_SEAT } from "@common/contracts/limits";
import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { createHistoryRunQueries } from "@server/common/control-db/queries/history-runs";
import { sweepUsage } from "@server/common/control-db/queries/space-usage-sweep";
import { createWindowQueries } from "@server/common/control-db/queries/windows";
import { digest } from "@server/common/platform/digest";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { headOf } from "../../../support/change-feed";
import {
  CHAT,
  DEVICE,
  GROUP,
  NOVEMBER,
  NOW,
  OCTOBER,
  TENANT,
  makeUsageWorld,
  signal,
} from "../../../support/space-usage-fixture";
import {
  DAY_MS,
  makeStoreFixture,
  SIGNAL,
  snapshotOf,
} from "../../../support/store-billing-fixture";

// Periods, upgrades, what the members' devices are told, what a failure gives back, and two replicas at once
// (BP-03, C134).

const NONE = { eventId: null, groupId: null };

test("a Space counts in its store billing period, a renewal starts a new count, and work reserved before it settles where it was reserved", async () => {
  const world = await makeUsageWorld({ monthly: 100, gift: false });
  try {
    // The store's period, not the calendar month: October 5 to November 5.
    const first = { start: Date.UTC(2026, 9, 5), end: Date.UTC(2026, 10, 5) };
    const second = { start: first.end, end: Date.UTC(2026, 11, 5) };
    await world.setTerms({ monthly: 100, period: first });
    const old = await world.enqueue(100);
    expect(old.result.kind).toBe("enqueued");
    expect((await world.enqueue(1)).result).toEqual({
      kind: "quota_exhausted",
      resetsAt: first.end,
    });
    // The store's period ended and its renewal is late: the Space stays in the period, so no free month begins.
    expect((await world.enqueue(1, first.end + DAY_MS)).result.kind).toBe(
      "quota_exhausted",
    );
    // The renewal arrives: the entitlement carries the new period, and the count starts again.
    await world.setTerms({ monthly: 100, period: second });
    const renewed = await world.enqueue(70, second.start + DAY_MS);
    expect(renewed.result.kind).toBe("enqueued");
    // The old window commits in the new period: it counts in the period it was reserved in.
    await world.settleWindow({
      owner: old.jobId,
      jobId: old.jobId,
      windowKey: old.window.digest,
      history: false,
      messages: 100,
      now: second.start + DAY_MS,
    });
    const usage = await world.usage();
    expect(usage.periods.map((period) => [period.start, period.live])).toEqual([
      [first.start, 100],
      [second.start, 0],
    ]);
    // The new period still has its own reservation and thirty left.
    expect(usage.reservations).toEqual([
      {
        owner: renewed.jobId,
        kind: "job",
        start: second.start,
        gift: 0,
        quota: 70,
      },
    ]);
    expect((await world.enqueue(30, second.start + DAY_MS)).result.kind).toBe(
      "enqueued",
    );
  } finally {
    await world.cleanup();
  }
});

test("an operator grant counts calendar months in UTC", async () => {
  const world = await makeUsageWorld({ monthly: 100, gift: false });
  try {
    expect((await world.enqueue(100, OCTOBER.end - 1)).result.kind).toBe(
      "enqueued",
    );
    expect((await world.enqueue(1, OCTOBER.end - 1)).result).toEqual({
      kind: "quota_exhausted",
      resetsAt: OCTOBER.end,
    });
    // The next millisecond is November: a new row, a new count.
    expect((await world.enqueue(40, OCTOBER.end)).result.kind).toBe("enqueued");
    expect(
      (await world.usage()).periods.map((period) => [
        period.start,
        period.end,
        period.quota,
      ]),
    ).toEqual([
      [OCTOBER.start, OCTOBER.end, 100],
      [NOVEMBER.start, NOVEMBER.end, 100],
    ]);
  } finally {
    await world.cleanup();
  }
});

test("an upgrade mid-period raises the quota of the same count, and the Space can work again", async () => {
  const world = await makeUsageWorld({ monthly: 100, gift: false });
  try {
    const spent = await world.enqueue(100);
    await world.settleWindow({
      owner: spent.jobId,
      jobId: spent.jobId,
      windowKey: spent.window.digest,
      history: false,
      messages: 100,
    });
    expect((await world.enqueue(1)).result.kind).toBe("quota_exhausted");
    // Personal to Team: the entitlement's plan and quota change, and what was used stays used.
    await world.setTerms({ monthly: 1_000 });
    expect((await world.enqueue(500)).result.kind).toBe("enqueued");
    const usage = await world.usage();
    expect(usage.periods).toHaveLength(1);
    expect(usage.periods[0]).toMatchObject({ quota: 1_000, live: 100 });
    expect(usage.reservedQuota).toBe(500);
    // A downgrade below what is used refuses without taking anything back.
    await world.setTerms({ monthly: 50 });
    expect((await world.enqueue(1)).result.kind).toBe("quota_exhausted");
    expect((await world.usage()).periods[0]).toMatchObject({
      quota: 50,
      live: 100,
    });
  } finally {
    await world.cleanup();
  }
});

async function addMember(control: ControlDb) {
  await control.run(
    sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
      VALUES (${GROUP}, 'member-1', 'member', 1)`,
  );
}

test("each member is told once when the usage state changes, in either direction, and not when it stays the same", async () => {
  const world = await makeUsageWorld({ monthly: 100, gift: false });
  try {
    await addMember(world.control);
    const told = (user: string) =>
      world.control.db
        .selectFrom("change_entries")
        .select(["kind", "subject_id"])
        .where("user_id", "=", user)
        .where("kind", "=", "group_usage")
        .execute();
    // Work reserved short of the quota changes nothing a device could act on.
    const first = await world.enqueue(60);
    expect(await told(TENANT)).toEqual([]);
    // The reservation that takes the last messages closes the Space: both members' feeds say so.
    const last = await world.enqueue(40);
    expect(await told(TENANT)).toEqual([
      { kind: "group_usage", subject_id: GROUP },
    ]);
    expect(await told("member-1")).toEqual([
      { kind: "group_usage", subject_id: GROUP },
    ]);
    expect((await world.usage()).periods[0]!.notified).toBe(0);
    const head = await headOf(world.control, TENANT);
    // A refusal, and a window that settles what it reserved, leave the state as it was: no further entry.
    await world.enqueue(1);
    await world.settleWindow({
      owner: first.jobId,
      jobId: first.jobId,
      windowKey: first.window.digest,
      history: false,
      messages: 60,
    });
    expect(await headOf(world.control, TENANT)).toBe(head);
    // The 40 reserved fail for good: the sweep gives them back, the Space can work, and the feeds say so again.
    await world.control.run(
      sql`UPDATE jobs SET state = 'failed_final' WHERE id = ${last.jobId}`,
    );
    expect(await sweepUsage(world.control, { now: NOW }, signal)).toEqual({
      released: 1,
      pruned: 0,
    });
    expect(await headOf(world.control, TENANT)).toBe(head + 1);
    expect(await headOf(world.control, "member-1")).toBeGreaterThan(0);
    expect((await world.usage()).periods[0]!.notified).toBe(3);
    expect((await world.enqueue(40)).result.kind).toBe("enqueued");
  } finally {
    await world.cleanup();
  }
});

test("the sweep gives back what a failed or cancelled job reserved, and keeps what a queued, running or retrying job holds", async () => {
  const world = await makeUsageWorld({ monthly: 1_000, gift: false });
  try {
    const states = [
      "queued",
      "leased",
      "failed_retryable",
      "failed_final",
      "cancelled",
      "succeeded",
    ] as const;
    const jobs = [];
    for (const state of states) {
      const job = await world.enqueue(10);
      await world.control.run(
        sql`UPDATE jobs SET state = ${state} WHERE id = ${job.jobId}`,
      );
      jobs.push([state, job.jobId] as const);
    }
    expect((await world.usage()).reservedQuota).toBe(60);
    const swept = await sweepUsage(world.control, { now: NOW }, signal);
    expect(swept.released).toBe(3);
    expect(
      (await world.usage()).reservations.map((row) => row.owner).sort(),
    ).toEqual(
      jobs
        .filter(([state]) =>
          ["queued", "leased", "failed_retryable"].includes(state),
        )
        .map(([, id]) => id)
        .sort(),
    );
    // Nothing more to give back: a second sweep takes no write lock and changes nothing.
    expect(await sweepUsage(world.control, { now: NOW }, signal)).toEqual({
      released: 0,
      pruned: 0,
    });
  } finally {
    await world.cleanup();
  }
});

test("a history run keeps its reservation while it is active or paused, and gives back what is left when it is cancelled", async () => {
  const world = await makeUsageWorld({ monthly: 100 });
  try {
    await world.setGift(50);
    const { result } = await world.startRun([30, 30, 30]);
    if (result.kind !== "created") throw new Error(result.kind);
    const runs = createHistoryRunQueries(world.control);
    const control = (action: "pause" | "resume" | "cancel") =>
      runs.control(
        { tenantId: TENANT, runId: result.runId, action, now: NOW },
        signal,
      );
    expect((await world.usage()).reservations).toMatchObject([
      { gift: 50, quota: 40 },
    ]);
    await control("pause");
    expect(await sweepUsage(world.control, { now: NOW }, signal)).toEqual({
      released: 0,
      pruned: 0,
    });
    await control("resume");
    expect((await world.usage()).reservations).toHaveLength(1);
    await control("cancel");
    expect(await sweepUsage(world.control, { now: NOW }, signal)).toMatchObject(
      { released: 1 },
    );
    // The gift and the quota are free again.
    expect((await world.usage()).reservations).toEqual([]);
    expect((await world.startRun([200])).result.kind).toBe("created");
  } finally {
    await world.cleanup();
  }
});

test("usage records of windows committed long ago are pruned, and a recent one is kept", async () => {
  const world = await makeUsageWorld({ monthly: 100, gift: false });
  try {
    const job = await world.enqueue(10);
    await world.settleWindow({
      owner: job.jobId,
      jobId: job.jobId,
      windowKey: job.window.digest,
      history: false,
      messages: 10,
    });
    expect(
      await sweepUsage(world.control, { now: NOW + 80 * DAY_MS }, signal),
    ).toEqual({ released: 0, pruned: 0 });
    expect(
      await sweepUsage(world.control, { now: NOW + 91 * DAY_MS }, signal),
    ).toEqual({ released: 0, pruned: 1 });
    // The counter is the Space's summary: it stays.
    expect((await world.usage()).periods[0]).toMatchObject({ live: 10 });
  } finally {
    await world.cleanup();
  }
});

test("two replicas asking for the last messages at once reserve exactly what is there, never more", async () => {
  const world = await makeUsageWorld({ monthly: 50, gift: false });
  const other = await openControlDb({
    url: world.url,
    busyTimeoutMs: 5000,
    logger: world.logger,
  });
  try {
    const replicas = [
      createWindowQueries(world.control),
      createWindowQueries(other),
    ];
    const asks = Array.from({ length: 12 }, (_, index) => {
      const window = {
        fromSeq: 1 + index * 100,
        throughSeq: 10 + index * 100,
        messageCount: 10,
        digest: digest("race", index),
      };
      const prepared = world.jobs.prepare({
        kind: "window",
        idempotencyKey: `window:${window.digest}`,
        priority: 0,
        payload: {
          tenantId: TENANT,
          chatKey: CHAT,
          ...window,
          uploadLockGeneration: 0,
        },
      });
      return replicas[index % 2]!.enqueue(
        { prepared, deviceId: DEVICE, messages: 10, now: NOW },
        signal,
      );
    });
    const answers = await Promise.all(asks);
    expect(answers.filter((answer) => answer.kind === "enqueued")).toHaveLength(
      5,
    );
    expect(
      answers.filter((answer) => answer.kind === "quota_exhausted"),
    ).toHaveLength(7);
    const usage = await world.usage();
    expect(usage.reservedQuota).toBe(50);
    expect(usage.reservations).toHaveLength(5);
    expect(
      await world.control.db.selectFrom("jobs").select("id").execute(),
    ).toHaveLength(5);
  } finally {
    await other.close();
    await world.cleanup();
  }
});

test("a new paid Space is credited its import gift once, whatever renews or upgrades it afterwards", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { owner, store, control } = fixture;
    const gift = async (groupId: string) =>
      (await control.db
        .selectFrom("space_gifts")
        .select(["total", "used"])
        .where("group_id", "=", groupId)
        .executeTakeFirst()) ?? null;
    // Personal: one seat. The gift is credited when the Space is made, with its first entitlement.
    const { groupId } = await fixture.subscribeAndCreate();
    expect(await gift(groupId)).toEqual({
      total: IMPORT_GIFT_PER_SEAT,
      used: 0,
    });
    // A renewal, then an upgrade to Team, bring a new period and more seats; the gift is not credited again.
    fixture.clock.set(35 * DAY_MS);
    await store.apply(
      snapshotOf(owner, {
        accessUntil: 65 * DAY_MS,
        periodStart: 35 * DAY_MS,
        periodEnd: 65 * DAY_MS,
        eventAt: 35 * DAY_MS,
      }),
      { eventId: "renewal", groupId: null },
      SIGNAL,
    );
    await store.apply(
      snapshotOf(owner, {
        productId: "space1.team",
        plan: "team",
        accessUntil: 70 * DAY_MS,
        periodStart: 40 * DAY_MS,
        periodEnd: 70 * DAY_MS,
        eventAt: 40 * DAY_MS,
      }),
      { eventId: "upgrade", groupId: null },
      SIGNAL,
    );
    expect(
      (
        await control.db
          .selectFrom("entitlements")
          .select("seats")
          .where("group_id", "=", groupId)
          .executeTakeFirstOrThrow()
      ).seats,
    ).toBe(10);
    expect(await gift(groupId)).toEqual({
      total: IMPORT_GIFT_PER_SEAT,
      used: 0,
    });
    // A Space bought with a Team subscription starts with ten seats' worth.
    const bought = await store.apply(
      snapshotOf(fixture.users[1]!.userId, {
        storeRef: "team-1",
        productId: "space2.team",
        plan: "team",
        slot: 2,
        accessUntil: 70 * DAY_MS,
        periodStart: 40 * DAY_MS,
        periodEnd: 70 * DAY_MS,
        eventAt: 40 * DAY_MS,
      }),
      NONE,
      SIGNAL,
    );
    expect(bought.subscription).toMatchObject({ plan: "team" });
    const created = await fixture.groups.create(
      fixture.users[1]!.userId,
      { operationId: "create-team-space", name: "Team Space" },
      SIGNAL,
    );
    if (created.kind !== "created") throw new Error(created.kind);
    expect(await gift(created.groupId)).toEqual({
      total: 10 * IMPORT_GIFT_PER_SEAT,
      used: 0,
    });
  } finally {
    await fixture.cleanup();
  }
});
