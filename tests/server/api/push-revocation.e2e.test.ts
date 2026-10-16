import { PushCapabilityResult } from "@common/contracts/http/push";
import { RegisterDeviceResult } from "@common/contracts/http/devices";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { startRelayHarness } from "../../support/relay-harness";
import { capabilityKeys } from "../../support/relay-keys";
import { spawnUploadLocksApi } from "../../support/upload-locks-process";

// M4b: when the API revokes a device (P3-14), the notification relay revokes every push registration that device
// made, through the API's own sweep and a revocation it signs. Manage tokens stay on the devices.

type Api = Awaited<ReturnType<typeof spawnUploadLocksApi>>;
type Session = Awaited<ReturnType<Api["session"]>>;
type Relay = Awaited<ReturnType<typeof startRelayHarness>>;

const encrypted = { "content-encoding": "aes128gcm", ttl: "60" };

async function device(session: Session, installationId: string) {
  const response = await session("/v2/devices", { installationId });
  const result = parseResponse(RegisterDeviceResult, await response.json());
  if (result instanceof type.errors || result.kind !== "registered")
    throw new Error("Device registration failed");
  return result.deviceId;
}

async function capability(session: Session) {
  const response = await session(
    "/v2/devices/push-capability",
    undefined,
    "POST",
  );
  const result = parseResponse(PushCapabilityResult, await response.json());
  if (result instanceof type.errors || result.kind !== "issued")
    throw new Error("Push capability refused");
  return result.capability;
}

function register(
  relay: r<Pick<Relay, "call">>,
  issued: string,
  token: string,
) {
  return relay.call("/v2/registrations", {
    method: "POST",
    headers: {
      authorization: `Bearer ${issued}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      network: "whatsapp",
      destination: { platform: "fcm", token },
    }),
  });
}

async function endpoint(
  relay: r<Pick<Relay, "call">>,
  issued: string,
  token: string,
) {
  const response = await register(relay, issued, token);
  expect(response.status).toBe(201);
  const body = (await response.json()) as { endpoint: string };
  return new URL(body.endpoint).pathname;
}

// The tokens source pushes went to. The revocation also moves the user's change feed, so the relay may be sent a
// feed doorbell (M4d) for the remaining device, whenever the doorbell sweep runs; those are not source pushes.
const sentTo = (calls: readonly r<{ body: string }>[]) =>
  calls.flatMap((call: r<{ body: string }>) => {
    const { message } = JSON.parse(call.body) as {
      message: { token: string; data: { type?: string } };
    };
    return message.data.type === undefined ? [message.token] : [];
  });

test("revoking a device on the API revokes its relay registrations, and its earlier capability registers nothing", async () => {
  const keys = capabilityKeys();
  // The relay's clock starts with the API fixture's, so the API's signed revocations are current.
  const relay = await startRelayHarness({ keys, now: 1000 });
  let api: Api | undefined;
  try {
    api = await spawnUploadLocksApi(1, {
      PUSH_CAPABILITY_SIGNING_KEY: keys.signingKey,
      NOTIFICATION_RELAY_URL: relay.origin,
    });
    const lost = await api.session(0);
    const kept = await api.session(0);
    const lostId = await device(lost, "installation-lost");
    await device(kept, "installation-kept");
    const lostCapability = await capability(lost);
    const lostPath = await endpoint(relay, lostCapability, "fcm-lost");
    const keptPath = await endpoint(relay, await capability(kept), "fcm-kept");
    expect(
      (await relay.push(lostPath, randomBytes(64), encrypted)).status,
    ).toBe(201);

    const revoked = await kept(`/v2/devices/${lostId}`, undefined, "DELETE");
    expect(revoked.status).toBe(200);
    await revoked.arrayBuffer();
    // The next sweep tells the relay; it confirms and the API records it.
    await api.advance(1);
    await relay.logs("registration.device_revoked");
    await api.logs("push.devices_revoked");

    const afterwards = await relay.push(lostPath, randomBytes(64), encrypted);
    expect(afterwards.status).toBe(410);
    await afterwards.arrayBuffer();
    expect(
      (await relay.push(keptPath, randomBytes(64), encrypted)).status,
    ).toBe(201);
    expect(sentTo(relay.fcm.calls)).toEqual(["fcm-lost", "fcm-kept"]);
    // A capability minted before the revocation is still unexpired, but registers nothing.
    const late = await register(relay, lostCapability, "fcm-lost-again");
    expect(late.status).toBe(401);
    await late.arrayBuffer();
    const row = await api.control.db
      .selectFrom("devices")
      .select(["revoked_at", "push_revoked_at"])
      .where("id", "=", lostId)
      .executeTakeFirstOrThrow();
    // Recorded, so later sweeps send it no more.
    expect(row).toEqual({ revoked_at: 1000, push_revoked_at: 1001 });
    // Nothing secret reaches either log.
    for (const line of [...api.lines, ...relay.lines]) {
      expect(line).not.toContain(lostCapability);
      expect(line).not.toContain(lostPath.slice("/push/".length));
    }
  } finally {
    try {
      await api?.cleanup();
    } finally {
      await relay.close();
    }
  }
});
