import { DoorbellData, DoorbellRung } from "@common/contracts/http/push";
import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { startRelayHarness } from "../../support/relay-harness";

// The relay's feed doorbell (M4d, C120): `POST /v2/doorbells`, signed by the API, sends every device of one user a
// payload-free FCM data message.

type Relay = Awaited<ReturnType<typeof startRelayHarness>>;

const IPHONE = "1a".repeat(32);
const encrypted = { "content-encoding": "aes128gcm", ttl: "600" };

const ring = (relay: r<Pick<Relay, "call">>, authorization: string) =>
  relay.call("/v2/doorbells", { method: "POST", headers: { authorization } });

function register(
  relay: r<Pick<Relay, "call" | "mint">>,
  user: string,
  device: string,
  network: "whatsapp" | "instagram",
  destination: r<Parameters<Relay["register"]>[0]>,
) {
  return relay.call("/v2/registrations", {
    method: "POST",
    headers: {
      authorization: relay.mint(user, device),
      "content-type": "application/json",
    },
    body: JSON.stringify({ network, destination }),
  });
}

const tokens = (relay: r<Pick<Relay, "fcm">>) =>
  relay.fcm.calls
    .map(
      (call: r<{ body: string }>) =>
        (JSON.parse(call.body) as { message: { token: string } }).message.token,
    )
    .sort();

test("a doorbell reaches each of the user's Android devices once, with no id or content, and no one else", async () => {
  const relay = await startRelayHarness();
  try {
    const fcm = (token: string) => ({ platform: "fcm" as const, token });
    // device-1 registered two source networks under one FCM token; one doorbell is enough for it.
    for (const network of ["whatsapp", "instagram"] as const)
      expect(
        (await register(relay, "user-1", "device-1", network, fcm("fcm-a")))
          .status,
      ).toBe(201);
    expect(
      (await register(relay, "user-1", "device-2", "whatsapp", fcm("fcm-b")))
        .status,
    ).toBe(201);
    expect(
      (
        await register(relay, "user-1", "device-3", "whatsapp", {
          platform: "apns",
          environment: "production",
          token: IPHONE,
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await register(
          relay,
          "user-2",
          "device-9",
          "whatsapp",
          fcm("fcm-other"),
        )
      ).status,
    ).toBe(201);

    const rung = await ring(relay, relay.doorbell("user-1"));
    expect(rung.status).toBe(200);
    expect(DoorbellRung.assert(await rung.json())).toEqual({
      kind: "rung",
      devices: 2,
      failed: 0,
    });
    expect(tokens(relay)).toEqual(["fcm-a", "fcm-b"]);
    for (const call of relay.fcm.calls) {
      const { message } = JSON.parse(call.body) as {
        message: { data: unknown; android: unknown };
      };
      expect(DoorbellData.assert(message.data)).toEqual({ type: "feed" });
      expect(message.android).toEqual({
        priority: "NORMAL",
        ttl: "3600s",
        collapse_key: "feed",
      });
    }
    // APNs only shows alerts until M4c, so the iPhone is left out.
    expect(relay.apns.calls).toHaveLength(0);
    expect(relay.lines.join("")).not.toContain("fcm-a");
  } finally {
    await relay.close();
  }
});

test("only the API's doorbell rings: a capability, a revocation, an expired or malformed one sends nothing", async () => {
  const relay = await startRelayHarness();
  try {
    await register(relay, "user-1", "device-1", "whatsapp", {
      platform: "fcm",
      token: "fcm-a",
    });
    const statuses = [];
    for (const authorization of [
      "",
      relay.mint("user-1", "device-1"),
      relay.revocation("user-1", "device-1"),
      "Bearer not-a-doorbell",
    ])
      statuses.push((await ring(relay, authorization)).status);
    expect(statuses).toEqual([401, 401, 401, 401]);
    const signed = relay.doorbell("user-1");
    for (const [path, body] of [
      ["/v2/doorbells?user=user-1", undefined],
      ["/v2/doorbells", "{}"],
    ] as const) {
      const refused = await relay.call(path, {
        method: "POST",
        headers: { authorization: signed },
        ...(body === undefined ? {} : { body }),
      });
      expect(refused.status).toBe(400);
    }
    relay.clock.advance(600_001);
    expect((await ring(relay, signed)).status).toBe(401);
    expect(relay.fcm.calls).toHaveLength(0);
  } finally {
    await relay.close();
  }
});

test("a token FCM rejects loses its registrations, a failing send is counted, and a revoked device gets none", async () => {
  const relay = await startRelayHarness();
  try {
    const gone = await relay.register(
      { platform: "fcm", token: "fcm-gone" },
      "device-1",
    );
    await relay.register({ platform: "fcm", token: "fcm-lost" }, "device-3");
    const revoke = await relay.call("/v2/devices/device-3", {
      method: "DELETE",
      headers: { authorization: relay.revocation("user-1", "device-3") },
    });
    expect(revoke.status).toBe(200);
    await revoke.arrayBuffer();
    relay.fcm.reply({
      status: 404,
      body: JSON.stringify({
        error: {
          status: "NOT_FOUND",
          details: [
            {
              "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError",
              errorCode: "UNREGISTERED",
            },
          ],
        },
      }),
    });
    // Only the live device is rung; FCM says its token reaches no phone, so its registration ends.
    const rejected = await ring(relay, relay.doorbell("user-1"));
    expect(await rejected.json()).toEqual({
      kind: "rung",
      devices: 0,
      failed: 0,
    });
    expect(tokens(relay)).toEqual(["fcm-gone"]);
    const afterwards = await relay.push(gone.path, randomBytes(64), encrypted);
    expect(afterwards.status).toBe(410);
    await afterwards.arrayBuffer();

    await relay.register({ platform: "fcm", token: "fcm-down" }, "device-2");
    relay.fcm.calls.length = 0;
    relay.fcm.reply({ status: 503, body: "{}" });
    const failing = await ring(relay, relay.doorbell("user-1"));
    expect(await failing.json()).toEqual({
      kind: "rung",
      devices: 0,
      failed: 1,
    });
    // A failed send revokes nothing: the next doorbell reaches the same device.
    relay.fcm.calls.length = 0;
    const again = await ring(relay, relay.doorbell("user-1"));
    expect(await again.json()).toEqual({ kind: "rung", devices: 1, failed: 0 });
    expect(tokens(relay)).toEqual(["fcm-down"]);
  } finally {
    await relay.close();
  }
});
