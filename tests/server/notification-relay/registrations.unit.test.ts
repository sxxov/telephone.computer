import { PUSH_CAPABILITY_DOMAIN } from "@common/contracts/http/push";
import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { capabilityKeys, capabilityMinter } from "../../support/relay-keys";
import {
  APNS_TOKEN,
  FCM_TOKEN,
  RELAY_ORIGIN,
  relayUnit,
} from "../../support/relay-unit";

const signal = () => new AbortController().signal;
const apns = {
  platform: "apns",
  environment: "sandbox",
  token: APNS_TOKEN,
} as const;

describe("push registrations", () => {
  test("a capability from the API creates a registration whose tokens are stored only as digests", async () => {
    const relay = relayUnit({});
    const created = await relay.registrations.create(
      relay.mint("user-1", "device-1"),
      { network: "whatsapp", destination: apns },
      signal(),
    );
    if (created.kind !== "registered") throw new Error(created.kind);
    const endpoint = new URL(created.endpoint);
    expect(endpoint.origin).toBe(RELAY_ORIGIN);
    expect(endpoint.pathname).toMatch(/^\/push\/[A-Za-z0-9_-]{43}$/);
    expect(created.manageToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const endpointToken = endpoint.pathname.split("/")[2] ?? "";
    const create = relay.store.calls.find((call) => call.method === "create");
    expect(create?.args[0]).toMatchObject({
      id: created.registrationId,
      userId: "user-1",
      deviceId: "device-1",
      network: "whatsapp",
      destination: apns,
    });
    const stored = JSON.stringify(relay.store.calls);
    expect(stored).not.toContain(endpointToken);
    expect(stored).not.toContain(created.manageToken);
    expect(relay.lines.join("")).not.toContain(endpointToken);
  });

  test("a missing, malformed, forged, foreign or expired capability is refused", async () => {
    const relay = relayUnit({});
    const input = { network: "whatsapp", destination: apns } as const;
    const valid = relay.mint("user-1", "device-1");
    const [claims = ""] = valid.slice("Bearer ".length).split(".");
    const forger = generateKeyPairSync("ed25519").privateKey;
    const forged = sign(
      null,
      Buffer.from(`${PUSH_CAPABILITY_DOMAIN}.${claims}`),
      forger,
    ).toString("base64url");
    const foreign = capabilityMinter(capabilityKeys().signingKey, relay.clock);
    const refused = [
      undefined,
      "",
      valid.slice("Bearer ".length),
      "Bearer not-a-capability",
      `Bearer ${claims}.${forged}`,
      foreign("user-1", "device-1"),
    ];
    for (const authorization of refused)
      expect(
        await relay.registrations.create(authorization, input, signal()),
      ).toEqual({ kind: "unauthenticated" });
    relay.clock.advance(600_000);
    expect(await relay.registrations.create(valid, input, signal())).toEqual({
      kind: "unauthenticated",
    });
    expect(relay.store.calls.some((call) => call.method === "create")).toBe(
      false,
    );
  });

  test("a platform the relay has no credentials for is unavailable", async () => {
    const relay = relayUnit({}, ["fcm"]);
    expect(
      await relay.registrations.create(
        relay.mint("user-1", "device-1"),
        { network: "instagram", destination: apns },
        signal(),
      ),
    ).toEqual({ kind: "platform_unavailable" });
  });

  test("the manage token rotates the device token and revokes; other tokens cannot", async () => {
    const relay = relayUnit({});
    const mine = await relay.register("apns");
    const theirs = await relay.register("fcm", "device-2");
    const rotation = {
      destination: { platform: "fcm", token: FCM_TOKEN },
    } as const;
    for (const authorization of [
      undefined,
      `Bearer ${theirs.manageToken}`,
      relay.mint("user-1", "device-1"),
    ])
      expect(
        await relay.registrations.rotate(
          mine.registrationId,
          authorization,
          rotation,
          signal(),
        ),
      ).toEqual({ kind: "unauthenticated" });
    const owner = `Bearer ${mine.manageToken}`;
    expect(
      await relay.registrations.rotate(
        mine.registrationId,
        owner,
        rotation,
        signal(),
      ),
    ).toEqual({ kind: "rotated" });
    expect(
      relay.store.registrations.get(mine.registrationId)?.destination,
    ).toEqual({ platform: "fcm", token: FCM_TOKEN });
    expect(
      await relay.registrations.revoke(
        mine.registrationId,
        `Bearer ${theirs.manageToken}`,
        signal(),
      ),
    ).toEqual({ kind: "unauthenticated" });
    expect(
      await relay.registrations.revoke(mine.registrationId, owner, signal()),
    ).toEqual({ kind: "revoked" });
    expect(
      await relay.registrations.revoke(mine.registrationId, owner, signal()),
    ).toEqual({ kind: "revoked" });
    expect(
      relay.store.calls.filter((call) => call.method === "revoke"),
    ).toHaveLength(1);
    expect(
      await relay.registrations.rotate(
        mine.registrationId,
        owner,
        rotation,
        signal(),
      ),
    ).toEqual({ kind: "registration_revoked" });
    expect(relay.store.registrations.get(theirs.registrationId)?.revoked).toBe(
      false,
    );
  });

  test("the API's device revocation revokes that device's registrations, and its capabilities register nothing after", async () => {
    const relay = relayUnit({});
    const lost = await relay.register("fcm", "device-lost");
    const lostAgain = await relay.register("apns", "device-lost");
    const kept = await relay.register("fcm", "device-kept");
    // Minted before the revocation, still unexpired after it.
    const early = relay.mint("user-1", "device-lost");
    // A push capability, a revocation for another device or path, and a foreign key are refused.
    const foreign = capabilityMinter(capabilityKeys().signingKey, relay.clock);
    for (const [deviceId, authorization] of [
      ["device-lost", relay.mint("user-1", "device-lost")],
      ["device-lost", relay.revocation("user-1", "device-kept")],
      ["device-kept", relay.revocation("user-1", "device-lost")],
      ["device-lost", foreign("user-1", "device-lost")],
      ["device-lost", undefined],
    ] as const)
      expect(
        await relay.registrations.revokeDevice(
          deviceId,
          authorization,
          signal(),
        ),
      ).toEqual({ kind: "unauthenticated" });
    const revocation = relay.revocation("user-1", "device-lost");
    expect(
      await relay.registrations.revokeDevice(
        "device-lost",
        revocation,
        signal(),
      ),
    ).toEqual({ kind: "device_revoked", registrations: 2 });
    expect(
      await relay.registrations.revokeDevice(
        "device-lost",
        revocation,
        signal(),
      ),
    ).toEqual({ kind: "device_revoked", registrations: 0 });
    for (const registration of [lost, lostAgain])
      expect(
        relay.store.registrations.get(registration.registrationId)?.revoked,
      ).toBe(true);
    expect(relay.store.registrations.get(kept.registrationId)?.revoked).toBe(
      false,
    );
    expect(
      await relay.registrations.create(
        early,
        { network: "whatsapp", destination: apns },
        signal(),
      ),
    ).toEqual({ kind: "unauthenticated" });
    // An expired revocation is refused.
    relay.clock.advance(600_000);
    expect(
      await relay.registrations.revokeDevice(
        "device-lost",
        revocation,
        signal(),
      ),
    ).toEqual({ kind: "unauthenticated" });
    expect(relay.lines.join("")).not.toContain(revocation.slice(7));
  });

  test("rotating to a platform the relay cannot send to is unavailable", async () => {
    const relay = relayUnit({}, ["apns"]);
    const registration = await relay.register("apns");
    expect(
      await relay.registrations.rotate(
        registration.registrationId,
        `Bearer ${registration.manageToken}`,
        { destination: { platform: "fcm", token: FCM_TOKEN } },
        signal(),
      ),
    ).toEqual({ kind: "platform_unavailable" });
  });
});
