import type { ControlDb } from "@server/common/control-db/client";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { entriesOf, headsOf } from "../../../support/change-feed";
import { makeDevicesFixture } from "../../../support/devices-fixture";

type DeviceQueries = Awaited<ReturnType<typeof makeDevicesFixture>>["devices"];
const SIGNAL = new AbortController().signal;

/** Registers `installationId` through each of the user's sessions; all bind one device. */
async function registerDevice(
  devices: r<DeviceQueries>,
  userId: string,
  sessionIds: readonly string[],
  installationId: string,
) {
  let deviceId = "";
  for (const sessionId of sessionIds) {
    const result = await devices.register(
      userId,
      sessionId,
      { installationId },
      SIGNAL,
    );
    if (result.kind !== "registered") throw new Error(result.kind);
    deviceId = result.deviceId;
  }
  return deviceId;
}

/** A queued job with one used and one unused stream ticket for `deviceId`. */
async function seedTickets(control: ControlDb, deviceId: string, now: number) {
  await control.batch([
    sql`INSERT INTO jobs (id, kind, idempotency_key, priority, max_attempts, run_after, created_at, updated_at)
      VALUES ('revocation-job', 'suggest', 'revocation-job', 0, 1, ${now}, ${now}, ${now})`,
    sql`INSERT INTO stream_tickets (ticket_digest, job_id, device_id, machine_id, expires_at, used_at, created_at)
      VALUES (${"a".repeat(64)}, 'revocation-job', ${deviceId}, 'machine-1', ${now + 1000}, NULL, ${now}),
        (${"b".repeat(64)}, 'revocation-job', ${deviceId}, 'machine-1', ${now + 1000}, ${now}, ${now})`,
  ]);
}

function sessionsOf(control: ControlDb, userId: string) {
  return control.db
    .selectFrom("session")
    .select(["id", "device_id"])
    .where("userId", "=", userId)
    .orderBy("id")
    .execute();
}

test("revoking a device ends its sessions, upload locks and unused tickets and tells the user's feed in one batch", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const { control, devices, locks, signal } = fixture;
    const userIds = fixture.users.map((user) => user.userId);
    const user = userIds[0]!;
    const sessions = fixture.sessions[0]!.map((session) => session.id);
    const kept = await registerDevice(
      devices,
      user,
      sessions.slice(0, 1),
      "installation-kept",
    );
    const lost = await registerDevice(
      devices,
      user,
      sessions.slice(1, 3),
      "installation-lost",
    );
    const chatKey = fixture.chatKeys[0]!;
    const held = await locks.acquire(user, sessions[1]!, lost, chatKey, signal);
    expect(held).toMatchObject({ kind: "granted", generation: 1 });
    await seedTickets(control, lost, fixture.clock.now());
    expect(await devices.list(user, kept, { limit: 1 })).toEqual({
      kind: "devices",
      items: [
        {
          deviceId: kept,
          createdAt: 1000,
          model: null,
          lastActiveAt: 1000,
          current: true,
        },
      ],
      next: kept,
    });
    const before = await headsOf(control, userIds);
    fixture.clock.advance(10);
    expect(await devices.revoke(user, lost, signal)).toEqual({
      kind: "revoked",
    });
    // The user's feed gained one entry naming the device; nobody else's changed.
    const after = await headsOf(control, userIds);
    expect(after.map((head, index) => head - before[index]!)).toEqual([
      1, 0, 0,
    ]);
    expect(await entriesOf(control, user, before[0]!)).toEqual([
      { kind: "device_revoked", deviceId: lost },
    ]);
    const device = await control.db
      .selectFrom("devices")
      .select("revoked_at")
      .where("id", "=", lost)
      .executeTakeFirstOrThrow();
    expect(device.revoked_at).toBe(1010);
    // Its two sessions are gone, so its next request is signed out; the kept device's session stays.
    expect(await sessionsOf(control, user)).toEqual([
      { id: sessions[0]!, device_id: kept },
    ]);
    expect(await devices.resolve(user, sessions[1]!)).toBeNull();
    // Its lock expired as a release would, so the next holder's generation follows on.
    expect(
      await locks.acquire(user, sessions[0]!, kept, chatKey, signal),
    ).toMatchObject({ kind: "granted", generation: 2 });
    const tickets = await control.db
      .selectFrom("stream_tickets")
      .select("ticket_digest")
      .execute();
    expect(tickets).toEqual([{ ticket_digest: "b".repeat(64) }]);
    expect(await devices.list(user, kept, { limit: 10 })).toEqual({
      kind: "devices",
      items: [
        {
          deviceId: kept,
          createdAt: 1000,
          model: null,
          lastActiveAt: 1000,
          current: true,
        },
      ],
      next: null,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a repeat, another user's device and an unknown id change nothing, and a device may revoke itself", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const { control, devices, signal } = fixture;
    const userIds = fixture.users.map((user) => user.userId);
    const [user, member] = userIds;
    const sessions = fixture.sessions[0]!.map((session) => session.id);
    const own = await registerDevice(
      devices,
      user!,
      sessions.slice(0, 1),
      "installation-own",
    );
    const other = await registerDevice(
      devices,
      user!,
      sessions.slice(1, 2),
      "installation-other",
    );
    expect(await devices.revoke(user!, other, signal)).toEqual({
      kind: "revoked",
    });
    const heads = await headsOf(control, userIds);
    const rows = await control.db.selectFrom("devices").selectAll().execute();
    for (const [actor, deviceId, kind] of [
      [user!, other, "existing"],
      [member!, own, "unknown_device"],
      [user!, "missing-device", "unknown_device"],
    ] as const)
      expect(await devices.revoke(actor, deviceId, signal)).toEqual({ kind });
    expect(await headsOf(control, userIds)).toEqual(heads);
    expect(
      await control.db.selectFrom("devices").selectAll().execute(),
    ).toEqual(rows);
    expect(await sessionsOf(control, user!)).toEqual([
      { id: sessions[0]!, device_id: own },
      { id: sessions[2]!, device_id: null },
    ]);
    // The device asking may revoke itself: its own session ends with the others it had.
    expect(await devices.revoke(user!, own, signal)).toEqual({
      kind: "revoked",
    });
    expect(await devices.resolve(user!, fixture.sessions[0]![0]!.id)).toBe(
      null,
    );
    expect(await entriesOf(control, user!)).toEqual([
      { kind: "device_revoked", deviceId: other },
      { kind: "device_revoked", deviceId: own },
    ]);
    expect(await devices.list(user!, null, { limit: 10 })).toEqual({
      kind: "devices",
      items: [],
      next: null,
    });
  } finally {
    await fixture.cleanup();
  }
});
