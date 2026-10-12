import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import { createDeviceQueries } from "@server/common/control-db/queries/devices";
import {
  createMvccUploadActor,
  settleConcurrent,
  type MvccClock,
  type MvccFixtures,
} from "./fixtures";
import { MVCC_UPLOAD_LOCK_TTL_MS } from "./limits";

async function lockLifecycle(
  holder: r<ReturnType<typeof createMvccUploadActor>>,
  successor: r<ReturnType<typeof createMvccUploadActor>>,
  clock: r<MvccClock>,
  chat: string,
) {
  assert.deepEqual(await holder.acquire(chat), {
    kind: "granted",
    generation: 1,
    expiresAt: clock.now() + MVCC_UPLOAD_LOCK_TTL_MS,
  });
  assert.deepEqual(await successor.acquire(chat), {
    kind: "chat_upload_locked",
    expiresAt: clock.now() + MVCC_UPLOAD_LOCK_TTL_MS,
  });
  clock.advance(MVCC_UPLOAD_LOCK_TTL_MS);
  assert.deepEqual(await successor.acquire(chat), {
    kind: "granted",
    generation: 2,
    expiresAt: clock.now() + MVCC_UPLOAD_LOCK_TTL_MS,
  });
  assert.deepEqual(await holder.renew(chat, 1), { kind: "lost" });
  assert.deepEqual(await successor.renew(chat, 2), {
    kind: "ok",
    expiresAt: clock.now() + MVCC_UPLOAD_LOCK_TTL_MS,
  });
  assert.deepEqual(await successor.release(chat, 2), { kind: "ok" });
  assert.deepEqual(await holder.acquire(chat), {
    kind: "granted",
    generation: 3,
    expiresAt: clock.now() + MVCC_UPLOAD_LOCK_TTL_MS,
  });
  assert.deepEqual(await holder.release(chat, 2), { kind: "lost" });
}

export async function runMvccUploadLocks(
  control: ControlDb,
  peers: readonly ControlDb[],
  clock: r<MvccClock>,
  fixture: r<MvccFixtures>,
  signal: AbortSignal,
) {
  const userId = fixture.users[0]!.userId;
  const sessions = [
    fixture.sessions[0]![peers.length]!.id,
    fixture.sessions[0]![peers.length + 1]!.id,
  ];
  const devices = await settleConcurrent(
    sessions.map((session, index) =>
      createDeviceQueries(control, clock).register(
        userId,
        session,
        { installationId: `compat-lock-device-${index}` },
        signal,
      ),
    ),
  );
  assert(
    devices[0]!.kind === "registered" && devices[1]!.kind === "registered",
  );
  const actors = [devices[0]!.deviceId, devices[1]!.deviceId].map(
    (deviceId, index) => ({ userId, sessionId: sessions[index]!, deviceId }),
  );
  const holder = createMvccUploadActor(control, clock, actors[0]!, signal);
  const successor = createMvccUploadActor(control, clock, actors[1]!, signal);
  const chat = fixture.chatKeys[0]!;
  await lockLifecycle(holder, successor, clock, chat);
  const concurrent = await settleConcurrent(
    peers.map((peer, index) =>
      createMvccUploadActor(peer, clock, actors[index % 2]!, signal).acquire(
        fixture.chatKeys[1]!,
      ),
    ),
  );
  const grants = concurrent.filter((grant) => grant.kind === "granted").length;
  assert.equal(grants, 1);
  assert.equal(
    concurrent.filter((result) => result.kind === "chat_upload_locked").length,
    peers.length - 1,
  );
  await control.withWriteRetry(
    () =>
      control.run(
        control.db
          .updateTable("entitlements")
          .set({ active: 0 })
          .where("group_id", "=", fixture.groupId),
      ),
    signal,
  );
  try {
    assert.deepEqual(await holder.acquire(chat), { kind: "not_entitled" });
    assert.deepEqual(await holder.renew(chat, 3), { kind: "not_entitled" });
    assert.deepEqual(await holder.release(chat, 3), { kind: "ok" });
  } finally {
    await control.withWriteRetry(
      () =>
        control.run(
          control.db
            .updateTable("entitlements")
            .set({ active: 1 })
            .where("group_id", "=", fixture.groupId),
        ),
      signal,
    );
  }
  const rows = await control.db
    .selectFrom("upload_locks")
    .selectAll()
    .where("tenant_id", "=", userId)
    .execute();
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.chat_key === chat)?.generation, 3);
  return { writers: peers.length, locks: rows.length, grants: 3 + grants };
}
