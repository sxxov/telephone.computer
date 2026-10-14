import type { PushDestination } from "@common/contracts/http/push";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import {
  createCapabilityVerifier,
  createRevocationVerifier,
} from "@server/notification-relay/capability";
import { createDelivery } from "@server/notification-relay/deliver";
import {
  DELIVERY_DEDUPE_WINDOW_MS,
  STALE_CLAIM_MS,
} from "@server/notification-relay/limits";
import { createRegistrations } from "@server/notification-relay/registrations";
import { describe, expect, test } from "bun:test";
import { createManualClock } from "../../support/clock";
import { capabilityKeys, capabilityMinter } from "../../support/relay-keys";
import {
  openRelayStore,
  RELAY_DELIVERY_POLICY,
} from "../../support/relay-store";
import { fakeSender, sourcePush } from "../../support/relay-unit";

const signal = () => AbortSignal.timeout(5000);
const apns: PushDestination = {
  platform: "apns",
  environment: "production",
  token: "cd".repeat(32),
};
const fcm: PushDestination = { platform: "fcm", token: "fcm-rotated-token" };
const hex = (character: string) => character.repeat(64);

function registration(id: string, digit: string) {
  return {
    id,
    endpointDigest: hex(digit),
    manageDigest: hex("f"),
    userId: "user-1",
    deviceId: `device-${id}`,
    network: "whatsapp" as const,
    destination: apns,
    now: 1000,
  };
}

describe("registration store", () => {
  test("creates, rotates and revokes registrations by their stored digests", async () => {
    const relay = await openRelayStore();
    try {
      await relay.queries.create(registration("reg-1", "a"), signal());
      expect(await relay.queries.byEndpoint(hex("a"))).toEqual({
        id: "reg-1",
        revoked: false,
        destination: apns,
      });
      expect(await relay.queries.byEndpoint(hex("b"))).toBeUndefined();
      expect(await relay.queries.managed("reg-1")).toEqual({
        manageDigest: hex("f"),
        revoked: false,
      });
      expect(await relay.queries.rotate("reg-1", fcm, 2000, signal())).toBe(
        true,
      );
      // A rejection of the old token arrives after the rotation: the registration stays.
      expect(
        await relay.queries.revokeDestination("reg-1", apns, 3000, signal()),
      ).toBe(false);
      expect(await relay.queries.byEndpoint(hex("a"))).toMatchObject({
        revoked: false,
        destination: fcm,
      });
      expect(
        await relay.queries.revokeDestination("reg-1", fcm, 4000, signal()),
      ).toBe(true);
      expect(await relay.queries.rotate("reg-1", apns, 5000, signal())).toBe(
        false,
      );
      expect(
        await relay.store.db
          .selectFrom("push_registrations")
          .select(["revoked_at", "revoke_reason", "destination"])
          .execute(),
      ).toEqual([
        {
          revoked_at: 4000,
          revoke_reason: "destination_invalid",
          destination: fcm.token,
        },
      ]);
      await relay.queries.create(registration("reg-2", "b"), signal());
      await relay.queries.revoke("reg-2", 6000, signal());
      await relay.queries.revoke("reg-2", 7000, signal());
      expect(await relay.queries.managed("reg-2")).toEqual({
        manageDigest: hex("f"),
        revoked: true,
      });
    } finally {
      await relay.cleanup();
    }
  });

  test("a device revocation revokes its registrations with their deliveries and keeps it out for a while", async () => {
    const relay = await openRelayStore();
    try {
      const device = { userId: "user-1", deviceId: "device-lost" };
      const retention = { ms: 86_400_000, purgeLimit: 100 };
      for (const [id, digit] of [
        ["reg-1", "a"],
        ["reg-2", "b"],
      ] as const)
        expect(
          await relay.queries.create(
            { ...registration(id, digit), deviceId: device.deviceId },
            signal(),
          ),
        ).toBe(true);
      expect(
        await relay.queries.create(registration("reg-3", "c"), signal()),
      ).toBe(true);
      await relay.queries.claim(
        { registrationId: "reg-1", messageDigest: hex("1") },
        2000,
        signal(),
      );
      expect(
        await relay.queries.revokeDevice(device, 3000, retention, signal()),
      ).toBe(2);
      expect(
        await relay.queries.revokeDevice(device, 4000, retention, signal()),
      ).toBe(0);
      expect(
        await relay.store.db
          .selectFrom("push_registrations")
          .select(["id", "revoked_at", "revoke_reason"])
          .orderBy("id")
          .execute(),
      ).toEqual([
        { id: "reg-1", revoked_at: 3000, revoke_reason: "device" },
        { id: "reg-2", revoked_at: 3000, revoke_reason: "device" },
        { id: "reg-3", revoked_at: null, revoke_reason: null },
      ]);
      expect(
        await relay.store.db
          .selectFrom("push_deliveries")
          .selectAll()
          .execute(),
      ).toEqual([]);
      // A capability minted before the revocation registers nothing.
      expect(
        await relay.queries.create(
          { ...registration("reg-4", "d"), deviceId: device.deviceId },
          signal(),
        ),
      ).toBe(false);
      // Another revocation a day later purges the old record; the device id is never reused.
      await relay.queries.revokeDevice(
        { userId: "user-1", deviceId: "device-other" },
        3000 + retention.ms,
        retention,
        signal(),
      );
      expect(
        await relay.store.db
          .selectFrom("revoked_devices")
          .select("device_id")
          .execute(),
      ).toEqual([{ device_id: "device-other" }]);
    } finally {
      await relay.cleanup();
    }
  });

  test("claims a digest once per destination: in flight, sent, released, abandoned and expired", async () => {
    const relay = await openRelayStore();
    try {
      await relay.queries.create(registration("reg-1", "a"), signal());
      await relay.queries.create(registration("reg-2", "b"), signal());
      const delivery = { registrationId: "reg-1", messageDigest: hex("1") };
      const claim = (now: number, which = delivery) =>
        relay.queries.claim(which, now, signal());
      expect(await claim(10_000)).toEqual({
        kind: "claimed",
        claimedAt: 10_000,
      });
      expect(await claim(10_001)).toEqual({ kind: "in_flight" });
      expect(
        await claim(10_002, {
          registrationId: "reg-2",
          messageDigest: hex("1"),
        }),
      ).toEqual({ kind: "claimed", claimedAt: 10_002 });
      await relay.queries.release(delivery, 10_000, signal());
      expect(await claim(10_003)).toEqual({
        kind: "claimed",
        claimedAt: 10_003,
      });
      await relay.queries.markSent(delivery, 10_003, 10_004, signal());
      expect(await claim(10_005)).toEqual({ kind: "duplicate" });
      // A stale claim's mark is ignored once another request took it over.
      const abandoned = { registrationId: "reg-1", messageDigest: hex("2") };
      await claim(20_000, abandoned);
      expect(await claim(20_000 + STALE_CLAIM_MS, abandoned)).toEqual({
        kind: "claimed",
        claimedAt: 20_000 + STALE_CLAIM_MS,
      });
      await relay.queries.markSent(abandoned, 20_000, 20_001, signal());
      expect(await claim(20_002 + STALE_CLAIM_MS, abandoned)).toEqual({
        kind: "in_flight",
      });
      expect(await claim(10_003 + DELIVERY_DEDUPE_WINDOW_MS)).toEqual({
        kind: "claimed",
        claimedAt: 10_003 + DELIVERY_DEDUPE_WINDOW_MS,
      });
    } finally {
      await relay.cleanup();
    }
  });

  test("keeps each destination's newest records and purges expired ones a page at a time", async () => {
    const relay = await openRelayStore({
      ...RELAY_DELIVERY_POLICY,
      perDestination: 3,
      purgeLimit: 2,
    });
    try {
      await relay.queries.create(registration("reg-1", "a"), signal());
      await relay.queries.create(registration("reg-2", "b"), signal());
      for (const digit of ["1", "2", "3", "4", "5"])
        await relay.queries.claim(
          { registrationId: "reg-1", messageDigest: hex(digit) },
          1000 + Number(digit),
          signal(),
        );
      const rows = () =>
        relay.store.db
          .selectFrom("push_deliveries")
          .select(["registration_id", "message_digest"])
          .orderBy("claimed_at")
          .execute();
      expect((await rows()).map((row) => row.message_digest)).toEqual([
        hex("3"),
        hex("4"),
        hex("5"),
      ]);
      await relay.queries.claim(
        { registrationId: "reg-2", messageDigest: hex("9") },
        1005 + DELIVERY_DEDUPE_WINDOW_MS,
        signal(),
      );
      expect((await rows()).map((row) => row.message_digest)).toEqual([
        hex("5"),
        hex("9"),
      ]);
      await relay.queries.revoke("reg-2", 2000, signal());
      expect((await rows()).map((row) => row.registration_id)).toEqual([
        "reg-1",
      ]);
    } finally {
      await relay.cleanup();
    }
  });

  test("delivery writes no payload: neither in any statement nor in the database files", async () => {
    const relay = await openRelayStore();
    try {
      const clock = createManualClock(1_800_000_000_000);
      const apnsSender = fakeSender();
      const lines: string[] = [];
      const logger = createLogger({
        service: "notification-relay",
        sink: (line) => lines.push(line),
        strict: true,
      });
      const keys = capabilityKeys();
      const created = await createRegistrations({
        queries: relay.queries,
        verify: createCapabilityVerifier(keys.publicKey, clock),
        verifyRevocation: createRevocationVerifier(keys.publicKey, clock),
        clock,
        logger,
        publicOrigin: "https://relay.example.test",
        platforms: new Set(["apns"]),
      }).create(
        capabilityMinter(keys.signingKey, clock)("user-1", "device-1"),
        { network: "whatsapp", destination: apns },
        signal(),
      );
      if (created.kind !== "registered") throw new Error(created.kind);
      const token = new URL(created.endpoint).pathname.split("/")[2] ?? "";
      const deliver = createDelivery(
        relay.queries,
        { apns: apnsSender.sender },
        clock,
        logger,
        createRegistry(),
      );
      const pushes = [sourcePush(4096), sourcePush(64), sourcePush(512)];
      apnsSender.next({ kind: "failed", code: "unknown", status: 500 });
      for (const { push } of pushes) await deliver(token, push, signal());
      for (const { push } of pushes) await deliver(token, push, signal());
      apnsSender.next({ kind: "destination_invalid", code: "Unregistered" });
      await deliver(token, sourcePush(128).push, signal());
      // Failed, sent, sent; the failed one again; two duplicates; the rejected token.
      expect(apnsSender.requests).toHaveLength(5);
      const statements = relay.statements.join("\n");
      expect(statements).toContain("INSERT INTO push_deliveries");
      const files = Buffer.concat(await relay.files());
      for (const { raw } of pushes) {
        for (const form of [
          raw.toString("base64url"),
          raw.toString("base64"),
          raw.toString("hex"),
        ].map((value) => value.slice(0, 48))) {
          expect(statements).not.toContain(form);
          expect(lines.join("")).not.toContain(form);
          expect(files.includes(Buffer.from(form))).toBe(false);
        }
        expect(files.includes(raw.subarray(0, 32))).toBe(false);
      }
    } finally {
      await relay.cleanup();
    }
  });
});
