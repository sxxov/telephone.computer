import type { PutSetupSummary } from "@common/contracts/http/device-setup";
import { SETUP_SUMMARY_MIN_INTERVAL_MS } from "@common/contracts/limits";
import { openControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createDeviceQueries } from "@server/common/control-db/queries/devices";
import { expect, test } from "bun:test";
import { sql, type RawBuilder } from "kysely";
import { makeControlDb } from "../../../support/control-db-fixture";
import { makeDevicesFixture } from "../../../support/devices-fixture";

// The setup summary kept with the device row (FT-08, C131): what is stored, the write-rate bound, and whose
// row a write can reach. The route's own validation is in tests/server/api/device-setup.e2e.test.ts.

type Fixture = Awaited<ReturnType<typeof makeDevicesFixture>>;

const fact = (
  id: PutSetupSummary["facts"][number]["fact"],
  state: PutSetupSummary["facts"][number]["state"] = "done",
  code: string | null = null,
): PutSetupSummary["facts"][number] => ({
  fact: id,
  state,
  code,
  since: "2026-10-17T08:00:00Z",
  budgetMs: 0,
  stuck: false,
  counts: [],
});
const FACT_IDS: PutSetupSummary["facts"][number]["fact"][] = [
  "signed_in",
  "device_registered",
  "push_registered",
  "chat_app_linked",
  "history_received",
  "space_active",
  "chats_registered",
  "sync_running",
  "first_suggestion_ready",
];
const whatsapp: PutSetupSummary = {
  network: "whatsapp",
  facts: [fact("signed_in"), fact("history_received", "working", "receiving")],
};
const instagram: PutSetupSummary = {
  network: "instagram",
  facts: [fact("chat_app_linked", "needs_user", "link_account")],
};

async function register(
  fixture: r<Fixture>,
  userIndex: number,
  sessionIndex: number,
) {
  const result = await fixture.devices.register(
    fixture.users[userIndex]!.userId,
    fixture.sessions[userIndex]![sessionIndex]!.id,
    { installationId: `installation-${userIndex}-${sessionIndex}` },
    fixture.signal,
  );
  if (result.kind !== "registered") throw new Error(result.kind);
  return result.deviceId;
}

async function stored(fixture: r<Fixture>, deviceId: string) {
  const row = await fixture.control.db
    .selectFrom("devices")
    .select(["setup_summary", "setup_summary_at"])
    .where("id", "=", deviceId)
    .executeTakeFirstOrThrow();
  return {
    at: row.setup_summary_at,
    summary:
      row.setup_summary === null
        ? null
        : (JSON.parse(row.setup_summary) as Record<string, unknown>),
  };
}

function put(fixture: r<Fixture>, deviceId: string, input: r<PutSetupSummary>) {
  return fixture.devices.putSetupSummary(
    fixture.users[0]!.userId,
    deviceId,
    input,
    fixture.signal,
  );
}

test("a summary is kept with the device row, one entry per network, each write replacing its network's entry", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const device = await register(fixture, 0, 0);
    expect(await stored(fixture, device)).toEqual({ at: null, summary: null });
    expect(await put(fixture, device, whatsapp)).toEqual({ kind: "stored" });
    expect(await stored(fixture, device)).toEqual({
      at: 1000,
      summary: { whatsapp: { reportedAt: 1000, facts: whatsapp.facts } },
    });
    // Another network's checklist lands beside it and leaves it as it was.
    fixture.clock.advance(SETUP_SUMMARY_MIN_INTERVAL_MS);
    expect(await put(fixture, device, instagram)).toEqual({ kind: "stored" });
    // The same network again replaces its facts whole: a fact it leaves out is gone.
    fixture.clock.advance(SETUP_SUMMARY_MIN_INTERVAL_MS);
    const later: PutSetupSummary = {
      network: "whatsapp",
      facts: [fact("signed_in", "failing", "unauthenticated")],
    };
    expect(await put(fixture, device, later)).toEqual({ kind: "stored" });
    expect(await stored(fixture, device)).toEqual({
      at: 1000 + 2 * SETUP_SUMMARY_MIN_INTERVAL_MS,
      summary: {
        whatsapp: {
          reportedAt: 1000 + 2 * SETUP_SUMMARY_MIN_INTERVAL_MS,
          facts: later.facts,
        },
        instagram: {
          reportedAt: 1000 + SETUP_SUMMARY_MIN_INTERVAL_MS,
          facts: instagram.facts,
        },
      },
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a device writes at most once per interval: an earlier write is refused with its wait and stores nothing", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const device = await register(fixture, 0, 0);
    const other = await register(fixture, 0, 1);
    expect(await put(fixture, device, whatsapp)).toEqual({ kind: "stored" });
    expect(await put(fixture, device, instagram)).toEqual({
      kind: "too_soon",
      retryAfterMs: SETUP_SUMMARY_MIN_INTERVAL_MS,
    });
    fixture.clock.advance(SETUP_SUMMARY_MIN_INTERVAL_MS - 1);
    expect(await put(fixture, device, instagram)).toEqual({
      kind: "too_soon",
      retryAfterMs: 1,
    });
    const refused = await stored(fixture, device);
    expect(refused.at).toBe(1000);
    expect(Object.keys(refused.summary!)).toEqual(["whatsapp"]);
    // The bound is per device: another device of the same user writes meanwhile.
    expect(await put(fixture, other, instagram)).toEqual({ kind: "stored" });
    // At the interval the device may write again, and the clock restarts there.
    fixture.clock.advance(1);
    expect(await put(fixture, device, instagram)).toEqual({ kind: "stored" });
    expect((await stored(fixture, device)).at).toBe(
      1000 + SETUP_SUMMARY_MIN_INTERVAL_MS,
    );
    expect(await put(fixture, device, whatsapp)).toEqual({
      kind: "too_soon",
      retryAfterMs: SETUP_SUMMARY_MIN_INTERVAL_MS,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("two replicas writing for one device in the same instant store one summary and refuse the other", async () => {
  const fixture = await makeDevicesFixture();
  let peer: Awaited<ReturnType<typeof openControlDb>> | undefined;
  try {
    peer = await openControlDb({ url: fixture.url, logger: fixture.logger });
    const device = await register(fixture, 0, 0);
    const results = await Promise.all([
      put(fixture, device, whatsapp),
      createDeviceQueries(peer, fixture.clock).putSetupSummary(
        fixture.users[0]!.userId,
        device,
        instagram,
        fixture.signal,
      ),
    ]);
    expect(results.map((result) => result.kind).sort()).toEqual([
      "stored",
      "too_soon",
    ]);
    const { summary } = await stored(fixture, device);
    expect(Object.keys(summary!)).toHaveLength(1);
  } finally {
    await peer?.close();
    await fixture.cleanup();
  }
});

test("a write reaches only the calling user's own live device", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const mine = await register(fixture, 0, 0);
    const second = await register(fixture, 0, 1);
    const theirs = await register(fixture, 1, 0);
    const required = { kind: "device_registration_required" } as const;
    // Another user's device id under this user's id, and an id no device has, change nothing.
    expect(await put(fixture, theirs, whatsapp)).toEqual(required);
    expect(await put(fixture, "no-such-device", whatsapp)).toEqual(required);
    expect(await stored(fixture, theirs)).toEqual({ at: null, summary: null });
    // A revoked device answers that it must register again and keeps what it had.
    expect(await put(fixture, second, instagram)).toEqual({ kind: "stored" });
    const before = await stored(fixture, second);
    fixture.clock.advance(SETUP_SUMMARY_MIN_INTERVAL_MS);
    await fixture.devices.revoke(
      fixture.users[0]!.userId,
      second,
      fixture.signal,
    );
    expect(await put(fixture, second, whatsapp)).toEqual(required);
    expect(await stored(fixture, second)).toEqual(before);
    // The live device wrote none of this, and the other user's own write still works.
    expect(await stored(fixture, mine)).toEqual({ at: null, summary: null });
    expect(
      await fixture.devices.putSetupSummary(
        fixture.users[1]!.userId,
        theirs,
        whatsapp,
        fixture.signal,
      ),
    ).toEqual({ kind: "stored" });
  } finally {
    await fixture.cleanup();
  }
});

test("the largest summary the schema allows, on every network, fits the stored size bound", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const device = await register(fixture, 0, 0);
    const largest = (network: PutSetupSummary["network"]): PutSetupSummary => ({
      network,
      facts: FACT_IDS.map((id) => ({
        ...fact(id, "needs_user"),
        code: "a".repeat(64),
        since: "2026-10-17T08:00:00.123456789+08:00",
        budgetMs: Number.MAX_SAFE_INTEGER,
        counts: Array.from({ length: 8 }, () => ({
          name: "a".repeat(32),
          value: Number.MAX_SAFE_INTEGER,
        })),
      })),
    });
    const networks: PutSetupSummary["network"][] = [
      "whatsapp",
      "instagram",
      "facebook_messenger",
    ];
    for (const network of networks) {
      fixture.clock.advance(SETUP_SUMMARY_MIN_INTERVAL_MS);
      expect(await put(fixture, device, largest(network))).toEqual({
        kind: "stored",
      });
    }
    const row = await fixture.control.db
      .selectFrom("devices")
      .select(sql<number>`length(setup_summary)`.as("size"))
      .where("id", "=", device)
      .executeTakeFirstOrThrow();
    expect(row.size).toBeGreaterThan(20_000);
    expect(row.size).toBeLessThanOrEqual(65_536);
  } finally {
    await fixture.cleanup();
  }
});

test("migration 0023 leaves existing devices without a summary, and the row refuses what is not a bounded summary", async () => {
  const fixture = await makeControlDb();
  try {
    const { db } = fixture.control;
    await migrateControlDb(db);
    await sql`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
      VALUES ('u1', 'U', 'u1@example.test', 1, '2026-10-01', '2026-10-01')`.execute(
      db,
    );
    // The database as the migration before it left it, with a device registered then.
    await sql`ALTER TABLE devices DROP COLUMN setup_summary_at`.execute(db);
    await sql`ALTER TABLE devices DROP COLUMN setup_summary`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0023-device-setup-summary'`.execute(
      db,
    );
    await sql`INSERT INTO devices (id, user_id, installation_id, created_at)
      VALUES ('d1', 'u1', 'i1', 4321)`.execute(db);
    expect(await migrateControlDb(db)).toBe(1);
    expect(
      (
        await sql`SELECT setup_summary, setup_summary_at FROM devices`.execute(
          db,
        )
      ).rows,
    ).toEqual([{ setup_summary: null, setup_summary_at: null }]);
    const write = (set: RawBuilder<unknown>) =>
      sql`UPDATE devices SET ${set} WHERE id = 'd1'`.execute(db);
    for (const refused of [
      sql`setup_summary = 'not json', setup_summary_at = 1`,
      sql`setup_summary = '[]', setup_summary_at = 1`,
      sql`setup_summary = ${JSON.stringify({ text: "x".repeat(65_536) })}, setup_summary_at = 1`,
      sql`setup_summary_at = 1`,
      sql`setup_summary = '{}', setup_summary_at = -1`,
    ])
      await expect(write(refused)).rejects.toThrow();
    await write(sql`setup_summary = '{}', setup_summary_at = 0`);
  } finally {
    await fixture.cleanup();
  }
});
