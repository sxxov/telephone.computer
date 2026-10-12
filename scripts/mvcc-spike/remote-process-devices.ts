import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import { createDeviceQueries } from "@server/common/control-db/queries/devices";
import {
  settleConcurrent,
  type MvccClock,
  type MvccFixtures,
} from "./fixtures";
import type { RemotePeers } from "./remote-process-runner";

function registerMany(
  peers: RemotePeers,
  fixture: r<MvccFixtures>,
  now: number,
  installation: r<(index: number) => string>,
) {
  return settleConcurrent(
    peers.map((peer, index) =>
      peer.request(
        {
          kind: "register",
          userId: fixture.users[0]!.userId,
          sessionId: fixture.sessions[0]![index]!.id,
          installationId: installation(index),
        },
        now,
      ),
    ),
  );
}

async function verifyDeviceBindings(
  control: ControlDb,
  fixture: r<MvccFixtures>,
  writers: number,
  deviceId: string,
  installationId: string,
) {
  const devices = await control.db
    .selectFrom("devices")
    .select(["id", "user_id", "installation_id", "revoked_at"])
    .execute();
  assert.deepEqual(devices, [
    {
      id: deviceId,
      user_id: fixture.users[0]!.userId,
      installation_id: installationId,
      revoked_at: null,
    },
  ]);
  const bound = await control.db
    .selectFrom("session")
    .select(["id", "device_id"])
    .where("userId", "=", fixture.users[0]!.userId)
    .where("device_id", "is not", null)
    .execute();
  assert.equal(bound.length, writers);
  assert.deepEqual(
    new Set(bound.map((row) => row.id)),
    new Set(
      fixture.sessions[0]!.slice(0, writers).map((session) => session.id),
    ),
  );
  assert(bound.every((row) => row.device_id === deviceId));
}

export async function processDevices(
  peers: RemotePeers,
  control: ControlDb,
  fixture: r<MvccFixtures>,
  clock: r<MvccClock>,
  signal: AbortSignal,
) {
  const userId = fixture.users[0]!.userId;
  const installationId = "hosted-shared-installation";
  const sessions = fixture.sessions[0]!;
  const registered = await registerMany(
    peers,
    fixture,
    clock.now(),
    () => installationId,
  );
  const deviceIds = registered.map((reply) => {
    assert(reply.result.kind === "registered");
    return reply.result.deviceId;
  });
  assert.equal(new Set(deviceIds).size, 1);
  const deviceId = deviceIds[0]!;
  await verifyDeviceBindings(
    control,
    fixture,
    peers.length,
    deviceId,
    installationId,
  );
  const confirmed = await registerMany(
    peers,
    fixture,
    clock.now(),
    () => installationId,
  );
  for (const reply of confirmed)
    assert.deepEqual(reply.result, { kind: "confirmed", deviceId });
  const refused = await registerMany(
    peers,
    fixture,
    clock.now(),
    (index) => `other-installation-${index}`,
  );
  for (const reply of refused)
    assert.deepEqual(reply.result, { kind: "session_bound_to_other_device" });
  const queries = createDeviceQueries(control, clock);
  assert.equal(
    await queries.resolve(fixture.users[2]!.userId, sessions[0]!.id),
    null,
  );
  const crossUser = await peers[0]!.request(
    {
      kind: "register",
      userId: fixture.users[2]!.userId,
      sessionId: sessions[0]!.id,
      installationId,
    },
    clock.now(),
  );
  assert.deepEqual(crossUser.result, { kind: "unauthenticated" });
  await verifyRevocation(
    peers,
    control,
    fixture,
    clock,
    { deviceId, installationId },
    signal,
  );
  return {
    sessions: peers.length,
    devices: 1,
    confirmations: peers.length,
    rebindRefusals: peers.length,
    revokedRefusals: peers.length + 1,
    crossUserRefusals: 1,
  };
}

async function verifyRevocation(
  peers: RemotePeers,
  control: ControlDb,
  fixture: r<MvccFixtures>,
  clock: r<MvccClock>,
  device: r<{ deviceId: string; installationId: string }>,
  signal: AbortSignal,
) {
  const { deviceId, installationId } = device;
  const userId = fixture.users[0]!.userId;
  const sessions = fixture.sessions[0]!;
  await control.withWriteRetry(
    () =>
      control.run(
        control.db
          .updateTable("devices")
          .set({ revoked_at: clock.now() })
          .where("id", "=", deviceId),
      ),
    signal,
  );
  const revoked = await registerMany(
    peers,
    fixture,
    clock.now(),
    () => installationId,
  );
  for (const reply of revoked)
    assert.deepEqual(reply.result, { kind: "device_revoked" });
  const unbound = await peers[0]!.request(
    {
      kind: "register",
      userId,
      sessionId: sessions[peers.length]!.id,
      installationId,
    },
    clock.now(),
  );
  assert.deepEqual(unbound.result, { kind: "device_revoked" });
  assert.equal(
    await createDeviceQueries(control, clock).resolve(userId, sessions[0]!.id),
    null,
  );
  assert.deepEqual(
    await control.db
      .selectFrom("devices")
      .select(["id", "revoked_at"])
      .execute(),
    [{ id: deviceId, revoked_at: clock.now() }],
  );
  assert.equal(
    (
      await control.db
        .selectFrom("session")
        .select("device_id")
        .where("id", "=", sessions[peers.length]!.id)
        .executeTakeFirstOrThrow()
    ).device_id,
    null,
  );
}
