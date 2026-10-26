import type { PutSetupSummary } from "@common/contracts/http/device-setup";
import { SETUP_SUMMARY_MIN_INTERVAL_MS } from "@common/contracts/limits";
import { openControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createDeviceQueries } from "@server/common/control-db/queries/devices";
import { expect, test } from "bun:test";
import { sql, type RawBuilder } from "kysely";
import { makeControlDb } from "../../../support/control-db-fixture";
import { rewindPlanTerms } from "../../../support/control-db-rewind";
import { makeDevicesFixture } from "../../../support/devices-fixture";

// The setup summary kept with the device row (FT-08, C131): what is stored, the write-rate bound (one clock per
// network, so a phone's connections never contend), and whose row a write can reach. The route's own validation
// is in tests/server/api/device-setup.e2e.test.ts.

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
const messenger: PutSetupSummary = {
  network: "facebook_messenger",
  facts: [fact("sync_running", "working", "starting")],
};
const INTERVAL = SETUP_SUMMARY_MIN_INTERVAL_MS;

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
    .select("setup_summary")
    .where("id", "=", deviceId)
    .executeTakeFirstOrThrow();
  return row.setup_summary === null
    ? null
    : (JSON.parse(row.setup_summary) as Record<string, unknown>);
}

function put(fixture: r<Fixture>, deviceId: string, input: r<PutSetupSummary>) {
  return fixture.devices.putSetupSummary(
    fixture.users[0]!.userId,
    deviceId,
    input,
    fixture.signal,
  );
}

const STORED = { kind: "stored" } as const;

test("a summary is kept with the device row, one entry per network, each write replacing its network's entry", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const device = await register(fixture, 0, 0);
    expect(await stored(fixture, device)).toBeNull();
    expect(await put(fixture, device, whatsapp)).toEqual(STORED);
    expect(await stored(fixture, device)).toEqual({
      whatsapp: { reportedAt: 1000, facts: whatsapp.facts },
    });
    // Another network's checklist lands beside it and leaves it as it was.
    fixture.clock.advance(INTERVAL);
    expect(await put(fixture, device, instagram)).toEqual(STORED);
    // The same network again replaces its facts whole: a fact it leaves out is gone.
    fixture.clock.advance(INTERVAL);
    const later: PutSetupSummary = {
      network: "whatsapp",
      facts: [fact("signed_in", "failing", "unauthenticated")],
    };
    expect(await put(fixture, device, later)).toEqual(STORED);
    expect(await stored(fixture, device)).toEqual({
      whatsapp: { reportedAt: 1000 + 2 * INTERVAL, facts: later.facts },
      instagram: { reportedAt: 1000 + INTERVAL, facts: instagram.facts },
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a phone's connections write back to back: each network has its own clock", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const device = await register(fixture, 0, 0);
    for (const network of [whatsapp, messenger, instagram])
      expect(await put(fixture, device, network)).toEqual(STORED);
    expect(Object.keys((await stored(fixture, device))!).sort()).toEqual([
      "facebook_messenger",
      "instagram",
      "whatsapp",
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("each network is held to its own interval, not to another network's", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const device = await register(fixture, 0, 0);
    // WhatsApp wrote at 1000 and Instagram 4 s later.
    expect(await put(fixture, device, whatsapp)).toEqual(STORED);
    fixture.clock.advance(4000);
    expect(await put(fixture, device, instagram)).toEqual(STORED);
    expect(await put(fixture, device, whatsapp)).toEqual({
      kind: "too_soon",
      retryAfterMs: INTERVAL - 4000,
    });
    fixture.clock.advance(INTERVAL - 4000);
    expect(await put(fixture, device, whatsapp)).toEqual(STORED);
    expect(await put(fixture, device, instagram)).toEqual({
      kind: "too_soon",
      retryAfterMs: 4000,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a network is written at most once per interval: an earlier write is refused with its wait and stores nothing", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const device = await register(fixture, 0, 0);
    const other = await register(fixture, 0, 1);
    expect(await put(fixture, device, whatsapp)).toEqual(STORED);
    const changed: PutSetupSummary = {
      network: "whatsapp",
      facts: [fact("signed_in", "failing", "unauthenticated")],
    };
    expect(await put(fixture, device, changed)).toEqual({
      kind: "too_soon",
      retryAfterMs: INTERVAL,
    });
    fixture.clock.advance(INTERVAL - 1);
    expect(await put(fixture, device, changed)).toEqual({
      kind: "too_soon",
      retryAfterMs: 1,
    });
    expect(await stored(fixture, device)).toEqual({
      whatsapp: { reportedAt: 1000, facts: whatsapp.facts },
    });
    // The bound is per device and network: another device writes the same network meanwhile.
    expect(await put(fixture, other, whatsapp)).toEqual(STORED);
    // At the interval the network may be written again, and its clock restarts there.
    fixture.clock.advance(1);
    expect(await put(fixture, device, changed)).toEqual(STORED);
    expect(await put(fixture, device, whatsapp)).toEqual({
      kind: "too_soon",
      retryAfterMs: INTERVAL,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("two replicas writing one network of one device in the same instant store one summary and refuse the other; two networks both land", async () => {
  const fixture = await makeDevicesFixture();
  let peer: Awaited<ReturnType<typeof openControlDb>> | undefined;
  try {
    peer = await openControlDb({ url: fixture.url, logger: fixture.logger });
    const user = fixture.users[0]!.userId;
    const replica = createDeviceQueries(peer, fixture.clock);
    const device = await register(fixture, 0, 0);
    const racing = await Promise.all([
      put(fixture, device, whatsapp),
      replica.putSetupSummary(
        user,
        device,
        { ...whatsapp, facts: [fact("signed_in")] },
        fixture.signal,
      ),
    ]);
    expect(racing.map((result) => result.kind).sort()).toEqual([
      "stored",
      "too_soon",
    ]);
    const different = await Promise.all([
      put(fixture, device, instagram),
      replica.putSetupSummary(user, device, messenger, fixture.signal),
    ]);
    expect(different).toEqual([STORED, STORED]);
    expect(Object.keys((await stored(fixture, device))!)).toHaveLength(3);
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
    expect(await stored(fixture, theirs)).toBeNull();
    // A revoked device answers that it must register again and keeps what it had.
    expect(await put(fixture, second, instagram)).toEqual(STORED);
    const before = await stored(fixture, second);
    fixture.clock.advance(INTERVAL);
    await fixture.devices.revoke(
      fixture.users[0]!.userId,
      second,
      fixture.signal,
    );
    expect(await put(fixture, second, whatsapp)).toEqual(required);
    expect(await stored(fixture, second)).toEqual(before);
    // The live device wrote none of this, and the other user's own write still works.
    expect(await stored(fixture, mine)).toBeNull();
    expect(
      await fixture.devices.putSetupSummary(
        fixture.users[1]!.userId,
        theirs,
        whatsapp,
        fixture.signal,
      ),
    ).toEqual(STORED);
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
    for (const network of networks)
      expect(await put(fixture, device, largest(network))).toEqual(STORED);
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

test("migrations 0023 and 0024 leave existing devices without a summary, and the row refuses what is not a bounded summary", async () => {
  const fixture = await makeControlDb();
  try {
    const { db } = fixture.control;
    await migrateControlDb(db);
    await sql`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
      VALUES ('u1', 'U', 'u1@example.test', 1, '2026-10-01', '2026-10-01')`.execute(
      db,
    );
    // The database as the migration before them left it, with a device registered then.
    await rewindPlanTerms(db);
    await sql`ALTER TABLE devices DROP COLUMN setup_summary`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name IN ('0023-device-setup-summary', '0024-setup-summary-per-network')`.execute(
      db,
    );
    await sql`INSERT INTO devices (id, user_id, installation_id, created_at)
      VALUES ('d1', 'u1', 'i1', 4321)`.execute(db);
    expect(await migrateControlDb(db)).toBe(10);
    expect(
      (await sql`SELECT setup_summary FROM devices`.execute(db)).rows,
    ).toEqual([{ setup_summary: null }]);
    // The device-wide stamp is gone: each network's own time is the only clock.
    await expect(
      sql`SELECT setup_summary_at FROM devices`.execute(db),
    ).rejects.toThrow();
    const write = (set: RawBuilder<unknown>) =>
      sql`UPDATE devices SET ${set} WHERE id = 'd1'`.execute(db);
    for (const refused of [
      sql`setup_summary = 'not json'`,
      sql`setup_summary = '[]'`,
      sql`setup_summary = ${JSON.stringify({ text: "x".repeat(65_536) })}`,
    ])
      await expect(write(refused)).rejects.toThrow();
    await write(sql`setup_summary = '{}'`);
  } finally {
    await fixture.cleanup();
  }
});

test("migration 0024 keeps the summaries a device already sent, and their own times hold each network to its interval", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const { db } = fixture.control;
    const device = await register(fixture, 0, 0);
    expect(await put(fixture, device, whatsapp)).toEqual(STORED);
    // The database as 0023 left it: the summary and the device-wide stamp beside it.
    await sql`ALTER TABLE devices ADD COLUMN setup_summary_at INTEGER`.execute(
      db,
    );
    await sql`UPDATE devices SET setup_summary_at = 1000 WHERE id = ${device}`.execute(
      db,
    );
    await rewindPlanTerms(db);
    await sql`DELETE FROM control_migrations WHERE name = '0024-setup-summary-per-network'`.execute(
      db,
    );
    expect(await migrateControlDb(db)).toBe(9);
    await expect(
      sql`SELECT setup_summary_at FROM devices`.execute(db),
    ).rejects.toThrow();
    expect(await stored(fixture, device)).toEqual({
      whatsapp: { reportedAt: 1000, facts: whatsapp.facts },
    });
    expect(await put(fixture, device, whatsapp)).toEqual({
      kind: "too_soon",
      retryAfterMs: INTERVAL,
    });
    expect(await put(fixture, device, instagram)).toEqual(STORED);
  } finally {
    await fixture.cleanup();
  }
});
