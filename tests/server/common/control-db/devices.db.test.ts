import { openControlDb } from "@server/common/control-db/client";
import { createDeviceQueries } from "@server/common/control-db/queries/devices";
import { expect, test } from "bun:test";
import { makeDevicesFixture } from "../../../support/devices-fixture";

test("an unbound live session creates and durably binds a new installation", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const user = fixture.users[0]!.userId;
    const session = fixture.sessions[0]![0]!.id;
    const result = await fixture.devices.register(
      user,
      session,
      { installationId: "installation-new" },
      fixture.signal,
    );
    expect(result.kind).toBe("registered");
    if (result.kind !== "registered")
      throw new Error("Expected device registration");
    expect(await fixture.devices.resolve(user, session)).toBe(result.deviceId);
    expect(
      await fixture.control.db.selectFrom("devices").selectAll().execute(),
    ).toEqual([
      {
        id: result.deviceId,
        user_id: user,
        installation_id: "installation-new",
        created_at: 1000,
        revoked_at: null,
        push_revoked_at: null,
        model: null,
        last_active_at: 1000,
        setup_summary: null,
        setup_summary_at: null,
      },
    ]);
    expect(
      (
        await fixture.control.db
          .selectFrom("session")
          .select("device_id")
          .where("id", "=", session)
          .executeTakeFirstOrThrow()
      ).device_id,
    ).toBe(result.deviceId);
  } finally {
    await fixture.cleanup();
  }
});

test("an unbound second session binds an existing installation without creating another device", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const user = fixture.users[0]!.userId;
    const first = await fixture.devices.register(
      user,
      fixture.sessions[0]![0]!.id,
      { installationId: "installation-existing" },
      fixture.signal,
    );
    const second = await fixture.devices.register(
      user,
      fixture.sessions[0]![1]!.id,
      { installationId: "installation-existing" },
      fixture.signal,
    );
    expect(first.kind).toBe("registered");
    expect(second).toEqual(first);
    expect(
      await fixture.control.db.selectFrom("devices").select("id").execute(),
    ).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});

test("same-installation refresh confirms while a different installation never rebinds the session", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const user = fixture.users[0]!.userId;
    const session = fixture.sessions[0]![0]!.id;
    const first = await fixture.devices.register(
      user,
      session,
      { installationId: "installation-stable" },
      fixture.signal,
    );
    if (first.kind !== "registered")
      throw new Error("Expected device registration");
    const before = await fixture.control.db
      .selectFrom("devices")
      .selectAll()
      .execute();
    fixture.clock.advance(10);
    expect(
      await fixture.devices.register(
        user,
        session,
        { installationId: "installation-stable" },
        fixture.signal,
      ),
    ).toEqual({ kind: "confirmed", deviceId: first.deviceId });
    expect(
      await fixture.devices.register(
        user,
        session,
        { installationId: "installation-reinstalled" },
        fixture.signal,
      ),
    ).toEqual({ kind: "session_bound_to_other_device" });
    // A confirm is a heartbeat: nothing but the last-active time moves.
    expect(
      await fixture.control.db.selectFrom("devices").selectAll().execute(),
    ).toEqual(before.map((row) => ({ ...row, last_active_at: 1010 })));
    expect(await fixture.devices.resolve(user, session)).toBe(first.deviceId);
  } finally {
    await fixture.cleanup();
  }
});

test("revoked installations are never revived and a fresh unbound installation registers separately", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const user = fixture.users[0]!.userId;
    const first = await fixture.devices.register(
      user,
      fixture.sessions[0]![0]!.id,
      { installationId: "installation-revoked" },
      fixture.signal,
    );
    if (first.kind !== "registered")
      throw new Error("Expected device registration");
    await fixture.control.run(
      fixture.control.db
        .updateTable("devices")
        .set({ revoked_at: fixture.clock.now() })
        .where("id", "=", first.deviceId),
    );
    const before = await fixture.control.db
      .selectFrom("devices")
      .selectAll()
      .execute();
    for (const session of fixture.sessions[0]!.slice(0, 2))
      expect(
        await fixture.devices.register(
          user,
          session.id,
          { installationId: "installation-revoked" },
          fixture.signal,
        ),
      ).toEqual({ kind: "device_revoked" });
    expect(
      await fixture.devices.resolve(user, fixture.sessions[0]![0]!.id),
    ).toBeNull();
    expect(
      await fixture.control.db.selectFrom("devices").selectAll().execute(),
    ).toEqual(before);
    const fresh = await fixture.devices.register(
      user,
      fixture.sessions[0]![1]!.id,
      { installationId: "installation-fresh" },
      fixture.signal,
    );
    expect(fresh.kind).toBe("registered");
    expect(
      (
        await fixture.control.db
          .selectFrom("devices")
          .select("revoked_at")
          .where("id", "=", first.deviceId)
          .executeTakeFirstOrThrow()
      ).revoked_at,
    ).toBe(1000);
  } finally {
    await fixture.cleanup();
  }
});

test("registration isolates users even when installation identifiers match", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const owner = fixture.users[0]!.userId;
    const other = fixture.users[2]!.userId;
    const ownerSession = fixture.sessions[0]![0]!.id;
    const otherSession = fixture.sessions[2]![0]!.id;
    expect(
      await fixture.devices.register(
        owner,
        otherSession,
        { installationId: "installation-shared" },
        fixture.signal,
      ),
    ).toEqual({ kind: "unauthenticated" });
    const first = await fixture.devices.register(
      owner,
      ownerSession,
      { installationId: "installation-shared" },
      fixture.signal,
    );
    const second = await fixture.devices.register(
      other,
      otherSession,
      { installationId: "installation-shared" },
      fixture.signal,
    );
    if (first.kind !== "registered" || second.kind !== "registered")
      throw new Error("Expected independent registrations");
    expect(first.deviceId).not.toBe(second.deviceId);
    expect(await fixture.devices.resolve(owner, otherSession)).toBeNull();
    expect(await fixture.devices.resolve(other, ownerSession)).toBeNull();
    expect(
      await fixture.control.db.selectFrom("devices").select("id").execute(),
    ).toHaveLength(2);
  } finally {
    await fixture.cleanup();
  }
});

test("a bound session cannot switch installations even when the requested installation is revoked", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const user = fixture.users[0]!.userId;
    const session = fixture.sessions[0]![0]!.id;
    const stable = await fixture.devices.register(
      user,
      session,
      { installationId: "installation-bound" },
      fixture.signal,
    );
    const revoked = await fixture.devices.register(
      user,
      fixture.sessions[0]![1]!.id,
      { installationId: "installation-other-revoked" },
      fixture.signal,
    );
    if (stable.kind !== "registered" || revoked.kind !== "registered")
      throw new Error("Expected fixture registrations");
    await fixture.control.run(
      fixture.control.db
        .updateTable("devices")
        .set({ revoked_at: 1000 })
        .where("id", "=", revoked.deviceId),
    );
    const before = await fixture.control.db
      .selectFrom("devices")
      .selectAll()
      .orderBy("id")
      .execute();
    expect(
      await fixture.devices.register(
        user,
        session,
        { installationId: "installation-other-revoked" },
        fixture.signal,
      ),
    ).toEqual({ kind: "session_bound_to_other_device" });
    expect(await fixture.devices.resolve(user, session)).toBe(stable.deviceId);
    expect(
      await fixture.control.db
        .selectFrom("devices")
        .selectAll()
        .orderBy("id")
        .execute(),
    ).toEqual(before);
  } finally {
    await fixture.cleanup();
  }
});

test("expired and deleted sessions cannot register or resolve a device", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const user = fixture.users[0]!.userId;
    const session = fixture.sessions[0]![0]!.id;
    expect(
      (
        await fixture.devices.register(
          user,
          session,
          { installationId: "installation-expiry" },
          fixture.signal,
        )
      ).kind,
    ).toBe("registered");
    fixture.clock.advance(60_000);
    expect(await fixture.devices.resolve(user, session)).toBeNull();
    expect(
      await fixture.devices.register(
        user,
        session,
        { installationId: "installation-expiry" },
        fixture.signal,
      ),
    ).toEqual({ kind: "unauthenticated" });
    await fixture.control.run(
      fixture.control.db.deleteFrom("session").where("id", "=", session),
    );
    expect(
      await fixture.devices.register(
        user,
        session,
        { installationId: "installation-deleted-session" },
        fixture.signal,
      ),
    ).toEqual({ kind: "unauthenticated" });
    expect(
      await fixture.control.db.selectFrom("devices").select("id").execute(),
    ).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});

test("concurrent registration on two handles creates one device for the same installation", async () => {
  const fixture = await makeDevicesFixture();
  let peer: Awaited<ReturnType<typeof openControlDb>> | undefined;
  try {
    peer = await openControlDb({ url: fixture.url, logger: fixture.logger });
    const user = fixture.users[0]!.userId;
    const queries = createDeviceQueries(peer, fixture.clock);
    const results = await Promise.all([
      fixture.devices.register(
        user,
        fixture.sessions[0]![0]!.id,
        { installationId: "installation-race" },
        fixture.signal,
      ),
      queries.register(
        user,
        fixture.sessions[0]![1]!.id,
        { installationId: "installation-race" },
        fixture.signal,
      ),
    ]);
    expect(results[0]!.kind).toBe("registered");
    expect(results[1]).toEqual(results[0]);
    const rows = await fixture.control.db
      .selectFrom("devices")
      .select("id")
      .execute();
    expect(rows).toHaveLength(1);
    expect(
      await fixture.devices.resolve(user, fixture.sessions[0]![0]!.id),
    ).toBe(rows[0]!.id);
    expect(await queries.resolve(user, fixture.sessions[0]![1]!.id)).toBe(
      rows[0]!.id,
    );
  } finally {
    try {
      await peer?.close();
    } finally {
      await fixture.cleanup();
    }
  }
});

test("concurrent different installations on one session bind once and never rebind", async () => {
  const fixture = await makeDevicesFixture();
  let peer: Awaited<ReturnType<typeof openControlDb>> | undefined;
  try {
    peer = await openControlDb({ url: fixture.url, logger: fixture.logger });
    const user = fixture.users[0]!.userId;
    const session = fixture.sessions[0]![0]!.id;
    const queries = createDeviceQueries(peer, fixture.clock);
    const results = await Promise.all([
      fixture.devices.register(
        user,
        session,
        { installationId: "installation-race-a" },
        fixture.signal,
      ),
      queries.register(
        user,
        session,
        { installationId: "installation-race-b" },
        fixture.signal,
      ),
    ]);
    expect(results.map((result) => result.kind).sort()).toEqual([
      "registered",
      "session_bound_to_other_device",
    ]);
    const rows = await fixture.control.db
      .selectFrom("devices")
      .select("id")
      .execute();
    expect(rows).toHaveLength(1);
    expect(await fixture.devices.resolve(user, session)).toBe(rows[0]!.id);
  } finally {
    try {
      await peer?.close();
    } finally {
      await fixture.cleanup();
    }
  }
});
