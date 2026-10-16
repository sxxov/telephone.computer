import { startFeedDoorbells } from "@server/api/schedulers/feed-doorbells";
import type { ControlDb } from "@server/common/control-db/client";
import {
  changeStatements,
  groupRecipients,
} from "@server/common/control-db/queries/changes";
import type { Clock } from "@server/common/platform/clock";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { makeDevicesFixture } from "../../support/devices-fixture";

type NotificationRelay = Parameters<typeof startFeedDoorbells>[0]["relay"];

// The API's feed doorbell sweep (M4d, C120) against the control DB, with a scripted relay: what it rings, how a
// burst coalesces, and that a failing relay never touches the feed.

const INTERVAL_MS = 5000;

/** The change a group's assignment makes: an entry in each member's feed, written the way the API's flows write it. */
function changeGroup(
  control: ControlDb,
  groupId: string,
  clock: Clock,
  kind: "group_chats" | "group_members" = "group_chats",
) {
  return control.withWriteRetry(
    () =>
      control.batch(
        changeStatements({
          kind,
          recipients: groupRecipients(groupId),
          when: sql<boolean>`1`,
          now: clock.now(),
        }),
      ),
    new AbortController().signal,
  );
}

function scriptedRelay(failing = false) {
  const rung: string[] = [];
  const relay: NotificationRelay = {
    ringUser: (userId: string) => {
      rung.push(userId);
      return failing
        ? Promise.reject(new Error("relay unavailable"))
        : Promise.resolve({ devices: 1, failed: 0 });
    },
    revokeDevice: () => Promise.reject(new Error("Unexpected revocation")),
  };
  return { relay, rung };
}

function sweeper(
  control: ControlDb,
  clock: Clock,
  relay: NotificationRelay,
  batchSize = 10,
) {
  const lines: string[] = [];
  const registry = createRegistry();
  const doorbells = startFeedDoorbells({
    db: control,
    relay,
    clock,
    registry,
    ticks: new EventTarget(),
    signal: new AbortController().signal,
    logger: createLogger({
      service: "api",
      strict: true,
      sink: (line) => lines.push(line),
    }),
    batchSize,
    minIntervalMs: INTERVAL_MS,
  });
  return { doorbells, lines, registry };
}

const feeds = (control: ControlDb) =>
  control.db
    .selectFrom("change_feeds")
    .select(["user_id", "head_seq", "rung_seq", "rung_at"])
    .orderBy("user_id")
    .execute();

test("a burst of changes rings each member once, and a later change waits out the interval", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const { control, clock, groupId, users } = fixture;
    const members = [users[0]!.userId, users[1]!.userId].sort();
    const { relay, rung } = scriptedRelay();
    const { doorbells, registry } = sweeper(control, clock, relay);
    await doorbells.sweep();
    // Nothing changed: nothing rings.
    expect(rung).toEqual([]);
    for (let change = 0; change < 3; change += 1)
      await changeGroup(control, groupId, clock);
    await changeGroup(control, groupId, clock, "group_members");
    await doorbells.sweep();
    expect(rung).toEqual(members);
    expect(
      (await feeds(control)).map((feed) => [feed.head_seq, feed.rung_seq]),
    ).toEqual([
      [4, 4],
      [4, 4],
    ]);
    // A change inside the interval is due, but this user was just rung.
    clock.advance(INTERVAL_MS - 1);
    await changeGroup(control, groupId, clock);
    await changeGroup(control, groupId, clock);
    await doorbells.sweep();
    expect(rung).toHaveLength(2);
    clock.advance(1);
    await doorbells.sweep();
    expect(rung).toEqual([...members, ...members]);
    // Rung through the head, so more sweeps ring nothing.
    await doorbells.sweep();
    clock.advance(INTERVAL_MS);
    await doorbells.sweep();
    expect(rung).toHaveLength(4);
    expect(registry.render()).toContain(
      'push_feed_doorbells_total{state="rung"} 4',
    );
    await doorbells.stop();
  } finally {
    await fixture.cleanup();
  }
});

test("a relay failure is logged once per sweep and never retried or written into the feed", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const { control, clock, groupId } = fixture;
    const { relay, rung } = scriptedRelay(true);
    const { doorbells, lines, registry } = sweeper(control, clock, relay);
    await changeGroup(control, groupId, clock);
    const before = await control.db
      .selectFrom("change_entries")
      .selectAll()
      .orderBy("user_id")
      .execute();
    await doorbells.sweep();
    expect(rung).toHaveLength(2);
    // One line for the two failed users, and no content in it.
    const failed = lines.filter((line) =>
      line.includes('"event":"push.doorbells_failed"'),
    );
    expect(failed).toHaveLength(1);
    expect(JSON.parse(failed[0]!)).toMatchObject({ count: 2 });
    expect(registry.render()).toContain(
      'push_feed_doorbells_total{state="failed"} 2',
    );
    // Best effort: the feed still holds the change for the device to read, and the sweep leaves it.
    expect(
      await control.db
        .selectFrom("change_entries")
        .selectAll()
        .orderBy("user_id")
        .execute(),
    ).toEqual(before);
    clock.advance(INTERVAL_MS);
    await doorbells.sweep();
    expect(rung).toHaveLength(2);
    // The next change rings again, through a relay that works by then.
    await changeGroup(control, groupId, clock);
    await doorbells.sweep();
    expect(rung).toHaveLength(4);
    await doorbells.stop();
  } finally {
    await fixture.cleanup();
  }
});

test("two replicas and a batch bound ring each due feed once", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const { control, clock, groupId } = fixture;
    const { relay, rung } = scriptedRelay();
    const first = sweeper(control, clock, relay, 1);
    const second = sweeper(control, clock, relay, 1);
    await changeGroup(control, groupId, clock);
    await Promise.all([first.doorbells.sweep(), second.doorbells.sweep()]);
    // Each replica took one user; the claim is the write, so no user went to both.
    expect(new Set(rung).size).toBe(2);
    expect(rung).toHaveLength(2);
    await first.doorbells.sweep();
    await second.doorbells.sweep();
    expect(rung).toHaveLength(2);
    await Promise.all([first.doorbells.stop(), second.doorbells.stop()]);
  } finally {
    await fixture.cleanup();
  }
});

test("the sweep reads only due feeds, through the partial index", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const plan = await sql<{ detail: string }>`EXPLAIN QUERY PLAN
      SELECT user_id FROM change_feeds
      WHERE head_seq > rung_seq AND (rung_at IS NULL OR rung_at <= ${0}) LIMIT 1`.execute(
      fixture.control.db,
    );
    expect(plan.rows.map((row) => row.detail).join(" ")).toContain(
      "change_feeds_due",
    );
  } finally {
    await fixture.cleanup();
  }
});
