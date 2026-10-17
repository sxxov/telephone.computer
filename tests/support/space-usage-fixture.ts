import type { StartHistoryRun } from "@common/contracts/http/history";
import type { ControlDb } from "@server/common/control-db/client";
import { createWindowQueries } from "@server/common/control-db/queries/windows";
import {
  calendarMonth,
  creditGift,
  settle,
  type UsagePeriod,
} from "@server/common/control-db/queries/space-usage";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { digest } from "@server/common/platform/digest";
import { sql } from "kysely";
import { entriesOf } from "./change-feed";
import { fundHistoryChat, startHistoryRun } from "./history-fixture";
import { makeJobFixture } from "./job-fixture";

// A Space, its owner's device and one chat it funds, on a control DB, for the message usage statements (BP-03).

export const TENANT = "owner-1";
export const GROUP = "group-1";
export const DEVICE = "device-1";
export const CHAT = digest("chat", "space-usage");
/** Mid-October 2026, UTC: the calendar month an operator grant counts in. */
export const NOW = Date.UTC(2026, 9, 10, 12);
export const OCTOBER = calendarMonth(NOW);
export const NOVEMBER = calendarMonth(OCTOBER.end);
export const signal = new AbortController().signal;

type Terms = {
  /** The plan's monthly messages. */
  monthly: number;
  seats?: number;
  /** Credit the import gift (a new Space has it; one made before 0026 does not). */
  gift?: boolean;
  /** A store billing period; an operator grant has none and counts calendar months. */
  period?: UsagePeriod;
};
type HistoryWindow = StartHistoryRun["windows"][number];
type Jobs = Pick<ReturnType<typeof createJobLifecycle>, "prepare">;

let sequence = 0;

/**
 * Enqueues a live window of `messages` messages as the route does: the result, the window and the id the job
 * would have. Pass `again` to ask for the same window a second time.
 */
async function enqueueWindow(
  control: ControlDb,
  jobs: Jobs,
  messages: number,
  now: number,
  again?: r<{ fromSeq: number; throughSeq: number; digest: string }>,
) {
  sequence += 1;
  const window = {
    fromSeq: again?.fromSeq ?? sequence * 1_000,
    throughSeq:
      again?.throughSeq ?? sequence * 1_000 + Math.max(messages, 1) - 1,
    messageCount: messages,
    digest: again?.digest ?? digest("window", [CHAT, sequence]),
  };
  const prepared = jobs.prepare({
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
  const result = await createWindowQueries(control).enqueue(
    { prepared, deviceId: DEVICE, messages, now },
    signal,
  );
  return { result, window, jobId: prepared.job.id };
}

/** Starts a history run whose windows hold `sizes` messages each, as the route does. */
async function startRun(
  control: ControlDb,
  jobs: Jobs,
  sizes: readonly number[],
  now: number,
) {
  sequence += 1;
  const planned: HistoryWindow[] = sizes.map((size, index) => ({
    fromSeq: sequence * 100_000 + index * 1_000,
    throughSeq: sequence * 100_000 + index * 1_000 + size - 1,
    messageCount: size,
    digest: digest("history_window", [CHAT, sequence, index]),
  }));
  const result = await startHistoryRun(control, jobs, {
    tenantId: TENANT,
    chatKey: CHAT,
    deviceId: DEVICE,
    windows: planned,
    now,
  });
  return { result, windows: planned };
}

export async function makeUsageWorld(terms: r<Terms>) {
  const fixture = await makeJobFixture();
  try {
    const { control, jobs } = fixture;
    await fundHistoryChat(control, {
      tenantId: TENANT,
      chatKey: CHAT,
      deviceId: DEVICE,
      groupId: GROUP,
      lockGeneration: 1,
    });
    const world = {
      ...fixture,
      /** Gives the Space's entitlement new terms, as a store event does. */
      async setTerms(next: r<Partial<Terms> & { monthly: number }>) {
        await control.run(
          sql`UPDATE entitlements SET plan = 'personal', seats = ${next.seats ?? terms.seats ?? 1},
            monthly_messages = ${next.monthly},
            period_start = ${next.period?.start ?? null}, period_end = ${next.period?.end ?? null}
            WHERE group_id = ${GROUP}`,
        );
      },
      /** Sets the import gift to `total` messages, which the catalogue's 10,000 a seat would make a test count. */
      async setGift(total: number) {
        await control.run(
          sql`UPDATE space_gifts SET total = ${total} WHERE group_id = ${GROUP}`,
        );
      },
      enqueue: (
        messages: number,
        now = NOW,
        again?: r<{ fromSeq: number; throughSeq: number; digest: string }>,
      ) => enqueueWindow(control, jobs, messages, now, again),
      startRun: (sizes: readonly number[], now = NOW) =>
        startRun(control, jobs, sizes, now),
      /** The commit batch's usage statements for one window, run alone; run twice it is a replay. */
      settleWindow(
        input: r<{
          owner: string;
          jobId: string;
          windowKey: string;
          history: boolean;
          messages: number;
          now?: number;
        }>,
      ) {
        const now = input.now ?? NOW;
        return control.batch(
          settle({ ...input, group: GROUP, month: calendarMonth(now), now }),
        );
      },
      usage: () => usageOf(control),
      entries: () => entriesOf(control, TENANT),
    };
    if (terms.gift ?? true) await control.run(creditGift(GROUP, NOW));
    await world.setTerms(terms);
    return world;
  } catch (error) {
    await fixture.cleanup();
    throw error;
  }
}

/** The Space's rows: the periods' counters, the gift, and what running work reserves, in total and per period. */
export async function usageOf(control: ControlDb) {
  const periods = await control.db
    .selectFrom("space_usage")
    .selectAll()
    .where("group_id", "=", GROUP)
    .orderBy("period_start")
    .execute();
  const gift = await control.db
    .selectFrom("space_gifts")
    .selectAll()
    .where("group_id", "=", GROUP)
    .executeTakeFirst();
  const held = await control.db
    .selectFrom("usage_reservations")
    .selectAll()
    .orderBy("created_at")
    .orderBy("owner_id")
    .execute();
  return {
    periods: periods.map((period) => ({
      start: period.period_start,
      end: period.period_end,
      quota: period.quota,
      live: period.live_messages,
      history: period.history_messages,
      giftUsed: period.gift_used,
      notified: period.notified_state,
    })),
    gift: gift === undefined ? null : { total: gift.total, used: gift.used },
    reservations: held.map((row) => ({
      owner: row.owner_id,
      kind: row.kind,
      start: row.period_start,
      gift: row.gift_messages,
      quota: row.quota_messages,
    })),
    reservedGift: held.reduce((sum, row) => sum + row.gift_messages, 0),
    reservedQuota: held.reduce((sum, row) => sum + row.quota_messages, 0),
    commits: await control.db
      .selectFrom("usage_commits")
      .select(["job_id", "window_key", "history", "messages", "period_start"])
      .orderBy("created_at")
      .orderBy("window_key")
      .execute(),
  };
}
