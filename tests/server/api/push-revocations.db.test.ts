import type { ControlDb } from "@server/common/control-db/client";
import type { Clock } from "@server/common/platform/clock";
import { startPushRevocations } from "@server/api/schedulers/push-revocations";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { expect, test } from "bun:test";
import { makeDevicesFixture } from "../../support/devices-fixture";

type NotificationRelay = Parameters<typeof startPushRevocations>[0]["relay"];

// The API's push revocation sweep (M4b) against the control DB, with a scripted relay.

/** The devices fixture with `count` of the first user's devices revoked, oldest first, one millisecond apart. */
async function revokedDevices(count: number) {
  const fixture = await makeDevicesFixture();
  const user = fixture.users[0]!.userId;
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const registered = await fixture.devices.register(
      user,
      fixture.sessions[0]![index]!.id,
      { installationId: `installation-${index}` },
      fixture.signal,
    );
    if (registered.kind !== "registered") throw new Error(registered.kind);
    ids.push(registered.deviceId);
  }
  for (const id of ids) {
    expect(await fixture.devices.revoke(user, id, fixture.signal)).toEqual({
      kind: "revoked",
    });
    fixture.clock.advance(1);
  }
  return { fixture, ids };
}

function sweeper(control: ControlDb, clock: Clock, relay: NotificationRelay) {
  const lines: string[] = [];
  const registry = createRegistry();
  const revocations = startPushRevocations({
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
    batchSize: 2,
    retryMs: 30_000,
  });
  return { revocations, lines, registry };
}

const pushRevokedAt = async (control: ControlDb) =>
  (
    await control.db
      .selectFrom("devices")
      .select(["id", "push_revoked_at"])
      .orderBy("revoked_at")
      .execute()
  ).map((row) => row.push_revoked_at);

test("a sweep sends a batch of revoked devices to the relay, oldest first, and records each it confirmed", async () => {
  const { fixture, ids } = await revokedDevices(3);
  const [oldest = "", middle = "", newest = ""] = ids;
  try {
    const sent: string[] = [];
    let failing: string | undefined = middle;
    const relay: NotificationRelay = {
      ringUser: () => Promise.reject(new Error("Unexpected doorbell")),
      revokeDevice: (_userId: string, deviceId: string) => {
        sent.push(deviceId);
        return deviceId === failing
          ? Promise.reject(new Error("relay unavailable"))
          : Promise.resolve(1);
      },
    };
    const { revocations, lines, registry } = sweeper(
      fixture.control,
      fixture.clock,
      relay,
    );
    await revocations.sweep();
    // The constructor's first sweep already ran; it took the two oldest, and the second failed.
    expect(sent).toEqual([oldest, middle]);
    expect(await pushRevokedAt(fixture.control)).toEqual([
      fixture.clock.now(),
      null,
      null,
    ]);
    expect(lines.join("")).toContain('"event":"push.relay_revocation_failed"');
    // This replica waits before it calls a failing relay again.
    await revocations.sweep();
    expect(sent).toHaveLength(2);
    failing = undefined;
    fixture.clock.advance(30_000);
    await revocations.sweep();
    expect(sent).toEqual([oldest, middle, middle, newest]);
    expect(
      (await pushRevokedAt(fixture.control)).every((at) => at !== null),
    ).toBe(true);
    await revocations.sweep();
    expect(sent).toHaveLength(4);
    expect(registry.render()).toContain(
      'push_device_revocations_total{state="revoked"} 3',
    );
    expect(registry.render()).toContain(
      'push_device_revocations_total{state="failed"} 1',
    );
    await revocations.stop();
  } finally {
    await fixture.cleanup();
  }
});
