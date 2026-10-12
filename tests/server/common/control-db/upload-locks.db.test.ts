import { openControlDb } from "@server/common/control-db/client";
import { createUploadLockQueries } from "@server/common/control-db/queries/upload-locks";
import { expect, test } from "bun:test";
import { makeUploadLocksFixture } from "../../../support/upload-locks-fixture";
import { seedFutureGroupChat } from "../../../support/groups-fixture";

test("grant persists one holder and first generation for an eligible owner chat", async () => {
  const fixture = await makeUploadLocksFixture();
  try {
    const { userId, sessionId, deviceId } = fixture.owner;
    const chat = fixture.chatKeys[0]!;
    expect(
      await fixture.locks.acquire(
        userId,
        sessionId,
        deviceId,
        chat,
        fixture.signal,
      ),
    ).toEqual({ kind: "granted", generation: 1, expiresAt: 1100 });
    expect(
      await fixture.control.db.selectFrom("upload_locks").selectAll().execute(),
    ).toEqual([
      {
        tenant_id: userId,
        chat_key: chat,
        device_id: deviceId,
        generation: 1,
        expires_at: 1100,
      },
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("locked returns the current expiry without changing holder or generation", async () => {
  const fixture = await makeUploadLocksFixture();
  try {
    const { owner, second } = fixture;
    const chat = fixture.chatKeys[0]!;
    await fixture.locks.acquire(
      owner.userId,
      owner.sessionId,
      owner.deviceId,
      chat,
      fixture.signal,
    );
    const before = await fixture.control.db
      .selectFrom("upload_locks")
      .selectAll()
      .execute();
    expect(
      await fixture.locks.acquire(
        second.userId,
        second.sessionId,
        second.deviceId,
        chat,
        fixture.signal,
      ),
    ).toEqual({ kind: "chat_upload_locked", expiresAt: 1100 });
    expect(
      await fixture.locks.acquire(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        chat,
        fixture.signal,
      ),
    ).toEqual({ kind: "chat_upload_locked", expiresAt: 1100 });
    expect(
      await fixture.control.db.selectFrom("upload_locks").selectAll().execute(),
    ).toEqual(before);
  } finally {
    await fixture.cleanup();
  }
});

test("expired takeover grants the successor a larger generation at the exact expiry", async () => {
  const fixture = await makeUploadLocksFixture();
  try {
    const { owner, second } = fixture;
    const chat = fixture.chatKeys[0]!;
    await fixture.locks.acquire(
      owner.userId,
      owner.sessionId,
      owner.deviceId,
      chat,
      fixture.signal,
    );
    fixture.clock.advance(100);
    expect(
      await fixture.locks.acquire(
        second.userId,
        second.sessionId,
        second.deviceId,
        chat,
        fixture.signal,
      ),
    ).toEqual({ kind: "granted", generation: 2, expiresAt: 1200 });
    expect(
      (
        await fixture.control.db
          .selectFrom("upload_locks")
          .select("device_id")
          .executeTakeFirstOrThrow()
      ).device_id,
    ).toBe(second.deviceId);
  } finally {
    await fixture.cleanup();
  }
});

test("stale renewal is lost and cannot extend a successor's lock", async () => {
  const fixture = await makeUploadLocksFixture();
  try {
    const { owner, second } = fixture;
    const chat = fixture.chatKeys[0]!;
    await fixture.locks.acquire(
      owner.userId,
      owner.sessionId,
      owner.deviceId,
      chat,
      fixture.signal,
    );
    fixture.clock.advance(100);
    await fixture.locks.acquire(
      second.userId,
      second.sessionId,
      second.deviceId,
      chat,
      fixture.signal,
    );
    const before = await fixture.control.db
      .selectFrom("upload_locks")
      .selectAll()
      .execute();
    expect(
      await fixture.locks.renew(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        chat,
        1,
        fixture.signal,
      ),
    ).toEqual({ kind: "lost" });
    expect(
      await fixture.locks.renew(
        second.userId,
        second.sessionId,
        second.deviceId,
        chat,
        1,
        fixture.signal,
      ),
    ).toEqual({ kind: "lost" });
    expect(
      await fixture.control.db.selectFrom("upload_locks").selectAll().execute(),
    ).toEqual(before);
  } finally {
    await fixture.cleanup();
  }
});

test("release expires the holder while preserving monotonic generation for reacquisition", async () => {
  const fixture = await makeUploadLocksFixture();
  try {
    const { owner, second } = fixture;
    const chat = fixture.chatKeys[0]!;
    await fixture.locks.acquire(
      owner.userId,
      owner.sessionId,
      owner.deviceId,
      chat,
      fixture.signal,
    );
    expect(
      await fixture.locks.release(
        second.userId,
        second.sessionId,
        second.deviceId,
        chat,
        1,
        fixture.signal,
      ),
    ).toEqual({ kind: "lost" });
    expect(
      await fixture.locks.release(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        chat,
        1,
        fixture.signal,
      ),
    ).toEqual({ kind: "ok" });
    expect(
      await fixture.locks.release(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        chat,
        1,
        fixture.signal,
      ),
    ).toEqual({ kind: "lost" });
    expect(
      await fixture.locks.acquire(
        second.userId,
        second.sessionId,
        second.deviceId,
        chat,
        fixture.signal,
      ),
    ).toEqual({ kind: "granted", generation: 2, expiresAt: 1100 });
    const before = await fixture.control.db
      .selectFrom("upload_locks")
      .selectAll()
      .execute();
    expect(
      await fixture.locks.release(
        second.userId,
        second.sessionId,
        second.deviceId,
        chat,
        1,
        fixture.signal,
      ),
    ).toEqual({ kind: "lost" });
    expect(
      await fixture.locks.release(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        chat,
        1,
        fixture.signal,
      ),
    ).toEqual({ kind: "lost" });
    expect(
      await fixture.locks.renew(
        second.userId,
        second.sessionId,
        second.deviceId,
        chat,
        1,
        fixture.signal,
      ),
    ).toEqual({ kind: "lost" });
    expect(
      await fixture.control.db.selectFrom("upload_locks").selectAll().execute(),
    ).toEqual(before);
  } finally {
    await fixture.cleanup();
  }
});

test("renew extends only a live current generation and never revives an expired lock", async () => {
  const fixture = await makeUploadLocksFixture();
  try {
    const { owner } = fixture;
    const chat = fixture.chatKeys[0]!;
    await fixture.locks.acquire(
      owner.userId,
      owner.sessionId,
      owner.deviceId,
      chat,
      fixture.signal,
    );
    fixture.clock.advance(50);
    expect(
      await fixture.locks.renew(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        chat,
        1,
        fixture.signal,
      ),
    ).toEqual({ kind: "ok", expiresAt: 1150 });
    expect(
      (
        await fixture.control.db
          .selectFrom("upload_locks")
          .select("generation")
          .executeTakeFirstOrThrow()
      ).generation,
    ).toBe(1);
    fixture.clock.advance(100);
    expect(
      await fixture.locks.renew(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        chat,
        1,
        fixture.signal,
      ),
    ).toEqual({ kind: "lost" });
    expect(
      await fixture.locks.release(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        chat,
        1,
        fixture.signal,
      ),
    ).toEqual({ kind: "lost" });
  } finally {
    await fixture.cleanup();
  }
});

for (const loss of [
  "entitlement",
  "membership",
  "group",
  "assignment",
] as const) {
  test(`acquire and renew recheck ${loss}, while the matching holder can release for cleanup`, async () => {
    const fixture = await makeUploadLocksFixture();
    try {
      const { owner } = fixture;
      const chat = fixture.chatKeys[0]!;
      await fixture.locks.acquire(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        chat,
        fixture.signal,
      );
      const before = await fixture.control.db
        .selectFrom("upload_locks")
        .selectAll()
        .execute();
      if (loss === "entitlement")
        await fixture.control.run(
          fixture.control.db
            .updateTable("entitlements")
            .set({ active: 0 })
            .where("group_id", "=", fixture.groupId),
        );
      else if (loss === "membership")
        await fixture.control.run(
          fixture.control.db
            .deleteFrom("group_members")
            .where("group_id", "=", fixture.groupId)
            .where("tenant_id", "=", owner.userId),
        );
      else if (loss === "group")
        await fixture.control.run(
          fixture.control.db
            .updateTable("groups")
            .set({ status: "paused" })
            .where("id", "=", fixture.groupId),
        );
      else
        await fixture.control.run(
          fixture.control.db
            .deleteFrom("group_assignments")
            .where("group_id", "=", fixture.groupId),
        );
      expect(
        await fixture.locks.acquire(
          owner.userId,
          owner.sessionId,
          owner.deviceId,
          chat,
          fixture.signal,
        ),
      ).toEqual({ kind: "not_entitled" });
      expect(
        await fixture.locks.renew(
          owner.userId,
          owner.sessionId,
          owner.deviceId,
          chat,
          1,
          fixture.signal,
        ),
      ).toEqual({ kind: "not_entitled" });
      expect(
        await fixture.control.db
          .selectFrom("upload_locks")
          .selectAll()
          .execute(),
      ).toEqual(before);
      expect(
        await fixture.locks.release(
          owner.userId,
          owner.sessionId,
          owner.deviceId,
          chat,
          1,
          fixture.signal,
        ),
      ).toEqual({ kind: "ok" });
    } finally {
      await fixture.cleanup();
    }
  });
}

test("independent owner chats and other tenants do not share a lock, and group membership never grants another owner's chat", async () => {
  const fixture = await makeUploadLocksFixture();
  try {
    const { owner, second, other, member } = fixture;
    const chat = fixture.chatKeys[0]!;
    const results = await Promise.all([
      fixture.locks.acquire(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        chat,
        fixture.signal,
      ),
      fixture.locks.acquire(
        second.userId,
        second.sessionId,
        second.deviceId,
        fixture.chatKeys[1]!,
        fixture.signal,
      ),
      fixture.locks.acquire(
        other.userId,
        other.sessionId,
        other.deviceId,
        chat,
        fixture.signal,
      ),
    ]);
    expect(results.map((result) => result.kind)).toEqual([
      "granted",
      "granted",
      "granted",
    ]);
    expect(
      await fixture.locks.acquire(
        member.userId,
        member.sessionId,
        member.deviceId,
        chat,
        fixture.signal,
      ),
    ).toEqual({ kind: "unknown_chat" });
    expect(
      await fixture.control.db
        .selectFrom("upload_locks")
        .select("tenant_id")
        .execute(),
    ).toHaveLength(3);
  } finally {
    await fixture.cleanup();
  }
});

for (const invalid of [
  "unbound",
  "wrong_device",
  "revoked",
  "other_user",
  "other_session",
  "expired_session",
  "deleted_session",
] as const) {
  test(`lock writes reject ${invalid} authority without changing the stored lease`, async () => {
    const fixture = await makeUploadLocksFixture();
    try {
      const { owner, second, other } = fixture;
      const chat = fixture.chatKeys[0]!;
      await fixture.locks.acquire(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        chat,
        fixture.signal,
      );
      const before = await fixture.control.db
        .selectFrom("upload_locks")
        .selectAll()
        .execute();
      let session = owner.sessionId;
      let device: string | null = owner.deviceId;
      if (invalid === "unbound") {
        session = fixture.sessions[0]![2]!.id;
        device = null;
      } else if (invalid === "wrong_device") device = second.deviceId;
      else if (invalid === "other_user") device = other.deviceId;
      else if (invalid === "other_session") {
        session = other.sessionId;
        device = other.deviceId;
      } else if (invalid === "revoked")
        await fixture.control.run(
          fixture.control.db
            .updateTable("devices")
            .set({ revoked_at: 1000 })
            .where("id", "=", device),
        );
      else if (invalid === "expired_session")
        await fixture.control.run(
          fixture.control.db
            .updateTable("session")
            .set({ expiresAt: new Date(1000).toISOString() })
            .where("id", "=", session),
        );
      else
        await fixture.control.run(
          fixture.control.db.deleteFrom("session").where("id", "=", session),
        );
      const expected = {
        kind:
          invalid === "expired_session" ||
          invalid === "deleted_session" ||
          invalid === "other_session"
            ? "unauthenticated"
            : "device_registration_required",
      } as const;
      expect(
        await fixture.locks.acquire(
          owner.userId,
          session,
          device,
          chat,
          fixture.signal,
        ),
      ).toEqual(expected);
      expect(
        await fixture.locks.renew(
          owner.userId,
          session,
          device,
          chat,
          1,
          fixture.signal,
        ),
      ).toEqual(expected);
      expect(
        await fixture.locks.release(
          owner.userId,
          session,
          device,
          chat,
          1,
          fixture.signal,
        ),
      ).toEqual(expected);
      expect(
        await fixture.control.db
          .selectFrom("upload_locks")
          .selectAll()
          .execute(),
      ).toEqual(before);
    } finally {
      await fixture.cleanup();
    }
  });
}

test("two actual handles racing for one owner chat grant exactly one durable holder", async () => {
  const fixture = await makeUploadLocksFixture();
  let peer: Awaited<ReturnType<typeof openControlDb>> | undefined;
  try {
    peer = await openControlDb({ url: fixture.url, logger: fixture.logger });
    const queries = createUploadLockQueries(peer, fixture.clock, {
      ttlMs: 100,
    });
    const { owner, second } = fixture;
    const chat = fixture.chatKeys[0]!;
    const results = await Promise.all([
      fixture.locks.acquire(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        chat,
        fixture.signal,
      ),
      queries.acquire(
        second.userId,
        second.sessionId,
        second.deviceId,
        chat,
        fixture.signal,
      ),
    ]);
    expect(results.map((result) => result.kind).sort()).toEqual([
      "chat_upload_locked",
      "granted",
    ]);
    const rows = await fixture.control.db
      .selectFrom("upload_locks")
      .selectAll()
      .execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.generation).toBe(1);
    expect([owner.deviceId, second.deviceId]).toContain(rows[0]!.device_id);
  } finally {
    try {
      await peer?.close();
    } finally {
      await fixture.cleanup();
    }
  }
});

test("the same owner chat assigned to another paid group retains one lock identity", async () => {
  const fixture = await makeUploadLocksFixture();
  try {
    const { owner, second } = fixture;
    const chat = fixture.chatKeys[0]!;
    await fixture.locks.acquire(
      owner.userId,
      owner.sessionId,
      owner.deviceId,
      chat,
      fixture.signal,
    );
    await fixture.control.batch([
      fixture.control.db.insertInto("groups").values({
        id: "second-paid-group",
        owner_tenant_id: owner.userId,
        status: "active",
        name: "Synthetic second group",
        created_at: 1000,
      }),
      fixture.control.db.insertInto("group_members").values({
        group_id: "second-paid-group",
        tenant_id: owner.userId,
        role: "owner",
        joined_at: 1000,
      }),
      fixture.control.db.insertInto("pilot_grants").values({
        id: "second-paid-grant",
        tenant_id: owner.userId,
        issued_at: 1000,
        consumed_group_id: "second-paid-group",
      }),
      fixture.control.db.insertInto("entitlements").values({
        group_id: "second-paid-group",
        grant_id: "second-paid-grant",
        active: 1,
        activated_at: 1000,
      }),
      fixture.control.db.insertInto("group_assignments").values({
        id: "second-paid-assignment",
        group_id: "second-paid-group",
        owner_tenant_id: owner.userId,
        mode: "chat",
        chat_key: chat,
        created_at: 1000,
      }),
    ]);
    expect(
      await fixture.locks.acquire(
        second.userId,
        second.sessionId,
        second.deviceId,
        chat,
        fixture.signal,
      ),
    ).toEqual({ kind: "chat_upload_locked", expiresAt: 1100 });
    await fixture.control.run(
      fixture.control.db
        .updateTable("groups")
        .set({ status: "paused" })
        .where("id", "=", fixture.groupId),
    );
    expect(
      await fixture.locks.acquire(
        second.userId,
        second.sessionId,
        second.deviceId,
        chat,
        fixture.signal,
      ),
    ).toEqual({ kind: "chat_upload_locked", expiresAt: 1100 });
    expect(
      await fixture.control.db.selectFrom("upload_locks").selectAll().execute(),
    ).toHaveLength(1);
    fixture.clock.advance(100);
    expect(
      await fixture.locks.acquire(
        second.userId,
        second.sessionId,
        second.deviceId,
        chat,
        fixture.signal,
      ),
    ).toEqual({ kind: "granted", generation: 2, expiresAt: 1200 });
  } finally {
    await fixture.cleanup();
  }
});

test("select-all assignments authorize owned chats, and unknown chats cannot acquire or renew", async () => {
  const fixture = await makeUploadLocksFixture();
  try {
    const { owner } = fixture;
    await fixture.control.batch([
      fixture.control.db
        .deleteFrom("group_assignments")
        .where("group_id", "=", fixture.groupId),
      fixture.control.db.insertInto("group_assignments").values({
        id: "select-all-device-chats",
        group_id: fixture.groupId,
        owner_tenant_id: owner.userId,
        mode: "select_all",
        chat_key: null,
        created_at: 1000,
      }),
    ]);
    const future = "e".repeat(64);
    await seedFutureGroupChat(fixture.control, owner.userId, future);
    expect(
      await fixture.locks.acquire(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        future,
        fixture.signal,
      ),
    ).toEqual({ kind: "granted", generation: 1, expiresAt: 1100 });
    expect(
      await fixture.locks.acquire(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        fixture.chatKeys[1]!,
        fixture.signal,
      ),
    ).toEqual({ kind: "granted", generation: 1, expiresAt: 1100 });
    const unknown = "f".repeat(64);
    expect(
      await fixture.locks.acquire(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        unknown,
        fixture.signal,
      ),
    ).toEqual({ kind: "unknown_chat" });
    expect(
      await fixture.locks.renew(
        owner.userId,
        owner.sessionId,
        owner.deviceId,
        unknown,
        1,
        fixture.signal,
      ),
    ).toEqual({ kind: "unknown_chat" });
    expect(
      await fixture.control.db.selectFrom("upload_locks").selectAll().execute(),
    ).toHaveLength(2);
  } finally {
    await fixture.cleanup();
  }
});
