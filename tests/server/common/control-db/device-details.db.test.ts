import { DEVICE_ACTIVE_TOUCH_MS } from "@server/common/control-db/limits";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { makeControlDb } from "../../../support/control-db-fixture";
import { rewindPlanTerms } from "../../../support/control-db-rewind";
import { makeDevicesFixture } from "../../../support/devices-fixture";

// What Settings shows of each device (M13): the model the app reported and when the device was last active.

type Fixture = Awaited<ReturnType<typeof makeDevicesFixture>>;

async function register(
  fixture: r<Fixture>,
  session: string,
  installationId: string,
  model?: string,
) {
  const result = await fixture.devices.register(
    fixture.users[0]!.userId,
    session,
    { installationId, ...(model === undefined ? {} : { model }) },
    fixture.signal,
  );
  if (result.kind !== "registered" && result.kind !== "confirmed")
    throw new Error(result.kind);
  return result.deviceId;
}

function listed(fixture: r<Fixture>) {
  return fixture.devices.list(fixture.users[0]!.userId, null, { limit: 10 });
}

test("a device lists the model it registered with and the time it registered", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const phone = await register(
      fixture,
      fixture.sessions[0]![0]!.id,
      "installation-phone",
      "  Pixel 8  ",
    );
    fixture.clock.advance(20);
    const tablet = await register(
      fixture,
      fixture.sessions[0]![1]!.id,
      "installation-tablet",
    );
    expect((await listed(fixture)).items).toEqual([
      {
        deviceId: phone,
        createdAt: 1000,
        model: "Pixel 8",
        lastActiveAt: 1000,
        current: false,
      },
      {
        deviceId: tablet,
        createdAt: 1020,
        model: null,
        lastActiveAt: 1020,
        current: false,
      },
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a confirm moves the last-active time and keeps or replaces the model, never clearing it", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const session = fixture.sessions[0]![0]!.id;
    const device = await register(
      fixture,
      session,
      "installation-a",
      "Pixel 8",
    );
    fixture.clock.advance(50);
    expect(await register(fixture, session, "installation-a")).toBe(device);
    expect((await listed(fixture)).items[0]).toMatchObject({
      model: "Pixel 8",
      lastActiveAt: 1050,
    });
    fixture.clock.advance(50);
    await register(fixture, session, "installation-a", "Pixel 9");
    expect((await listed(fixture)).items[0]).toMatchObject({
      model: "Pixel 9",
      lastActiveAt: 1100,
      createdAt: 1000,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a request touches the last-active time at most once per window, forward only, and never a revoked device", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const user = fixture.users[0]!.userId;
    const [first, second] = [
      fixture.sessions[0]![0]!.id,
      fixture.sessions[0]![1]!.id,
    ];
    const device = await register(fixture, first, "installation-active");
    // The seeded sessions last a minute; these requests span more than the touch window.
    await fixture.control.run(
      sql`UPDATE session SET "expiresAt" = ${new Date(10 ** 10).toISOString()}`,
    );
    const lastActive = async () =>
      (await listed(fixture)).items.find((item) => item.deviceId === device)!
        .lastActiveAt;
    const touch = () =>
      fixture.devices.resolveActive(user, first, fixture.signal);
    // Inside the window nothing is written.
    fixture.clock.advance(DEVICE_ACTIVE_TOUCH_MS - 1);
    expect(await touch()).toBe(device);
    expect(await lastActive()).toBe(1000);
    // Past it, the time moves to now; the next request in the new window leaves it.
    fixture.clock.advance(1);
    expect(await touch()).toBe(device);
    expect(await lastActive()).toBe(1000 + DEVICE_ACTIVE_TOUCH_MS);
    fixture.clock.advance(10);
    await touch();
    expect(await lastActive()).toBe(1000 + DEVICE_ACTIVE_TOUCH_MS);
    // Another replica that read an older time cannot move it back.
    await fixture.control.run(
      sql`UPDATE devices SET last_active_at = ${5_000_000} WHERE id = ${device}`,
    );
    fixture.clock.advance(DEVICE_ACTIVE_TOUCH_MS);
    expect(await touch()).toBe(device);
    expect(await lastActive()).toBe(5_000_000);
    // A session with no device, and a revoked device, are resolved and touched no more.
    expect(
      await fixture.devices.resolveActive(user, second, fixture.signal),
    ).toBeNull();
    await fixture.devices.revoke(user, device, fixture.signal);
    expect(await touch()).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

test("migration 0020 starts each existing device's last-active time at its registration", async () => {
  const fixture = await makeControlDb();
  try {
    const { db } = fixture.control;
    await migrateControlDb(db);
    await sql`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
      VALUES ('u1', 'U', 'u1@example.test', 1, '2026-10-01', '2026-10-01')`.execute(
      db,
    );
    // Put the database back as migration 0018 left it, with a device registered then. The plan terms (0025) and the
    // setup summary (0023 and 0024) go first, then 0022 and store billing (0021): its tables, and the column and index it added to groups.
    await rewindPlanTerms(db);
    await sql`DELETE FROM control_migrations WHERE name = '0024-setup-summary-per-network'`.execute(
      db,
    );
    await sql`ALTER TABLE devices DROP COLUMN setup_summary`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0023-device-setup-summary'`.execute(
      db,
    );
    await sql`DELETE FROM control_migrations WHERE name = '0022-store-close'`.execute(
      db,
    );
    await sql`DROP INDEX groups_recovery`.execute(db);
    await sql`ALTER TABLE groups DROP COLUMN recovery_until`.execute(db);
    await sql`DROP TABLE store_events`.execute(db);
    await sql`DROP TABLE store_subscriptions`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0021-store-billing'`.execute(
      db,
    );
    await sql`ALTER TABLE devices DROP COLUMN model`.execute(db);
    await sql`ALTER TABLE devices DROP COLUMN last_active_at`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0020-device-details'`.execute(
      db,
    );
    await sql`INSERT INTO devices (id, user_id, installation_id, created_at)
      VALUES ('d1', 'u1', 'i1', 4321), ('d2', 'u1', 'i2', 9)`.execute(db);
    expect(await migrateControlDb(db)).toBe(10);
    expect(
      (
        await sql<{ id: string; model: string | null; last_active_at: number }>`
          SELECT id, model, last_active_at FROM devices ORDER BY id`.execute(db)
      ).rows,
    ).toEqual([
      { id: "d1", model: null, last_active_at: 4321 },
      { id: "d2", model: null, last_active_at: 9 },
    ]);
    // A model is never blank or longer than a row should hold.
    await expect(
      sql`UPDATE devices SET model = '' WHERE id = 'd1'`.execute(db),
    ).rejects.toThrow();
    await expect(
      sql`UPDATE devices SET model = ${"m".repeat(65)} WHERE id = 'd1'`.execute(
        db,
      ),
    ).rejects.toThrow();
  } finally {
    await fixture.cleanup();
  }
});
