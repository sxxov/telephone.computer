import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import { createDeviceQueries } from "@server/common/control-db/queries/devices";
import {
  settleConcurrent,
  type MvccClock,
  type MvccFixtures,
} from "./fixtures";

export async function runMvccDeviceRace(
  control: ControlDb,
  peers: readonly ControlDb[],
  clock: r<MvccClock>,
  fixture: r<MvccFixtures>,
  signal: AbortSignal,
) {
  const userId = fixture.users[0]!.userId;
  const input = { installationId: "compat-shared-installation" };
  const results = await settleConcurrent(
    peers.map((peer, index) =>
      createDeviceQueries(peer, clock).register(
        userId,
        fixture.sessions[0]![index]!.id,
        input,
        signal,
      ),
    ),
  );
  assert(results.every((result) => result.kind === "registered"));
  const rows = await control.db
    .selectFrom("devices")
    .select("id")
    .where("user_id", "=", userId)
    .where("installation_id", "=", input.installationId)
    .execute();
  assert.equal(rows.length, 1);
  const queries = createDeviceQueries(control, clock);
  const sessionId = fixture.sessions[0]![0]!.id;
  assert.deepEqual(await queries.register(userId, sessionId, input, signal), {
    kind: "confirmed",
    deviceId: rows[0]!.id,
  });
  assert.deepEqual(
    await queries.register(
      userId,
      sessionId,
      { installationId: "compat-other-installation" },
      signal,
    ),
    { kind: "session_bound_to_other_device" },
  );
  assert.equal(await queries.resolve(userId, sessionId), rows[0]!.id);
  assert.equal(
    await queries.resolve(fixture.users[2]!.userId, sessionId),
    null,
  );
  return {
    writers: peers.length,
    registrations: results.length,
    devices: rows.length,
  };
}
