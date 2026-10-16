import { expect, test } from "bun:test";
import { PushData } from "@common/contracts/http/push";
import { RegisterSourcePushRequest } from "@common/contracts/native/push";
import { randomBytes } from "node:crypto";
import {
  ensurePushRegistration,
  registrationStore,
  type PushDeps,
} from "../../../packages/client/messenger/src/features/push/registration";
import {
  createRelayClient,
  type RelayFetch,
} from "../../../packages/client/messenger/src/features/push/relay";
import { startRelayHarness } from "../../support/relay-harness";

const connection = {
  version: 1 as const,
  network: "whatsapp" as const,
  connectionId: "connection-1",
  generation: "generation-1",
};

// fetch reads the request options without writing them.
const relayFetch: RelayFetch = (url, init) => fetch(url, init as RequestInit);

test("the app registers its FCM token with the relay and a source push reaches FCM as a data message", async () => {
  const relay = await startRelayHarness();
  try {
    const items = new Map<string, string>();
    const sources: unknown[] = [];
    let token = "android-device-token:APA91b_app_registration";
    const deps: PushDeps = {
      relay: createRelayClient(relay.origin, relayFetch),
      store: registrationStore({
        getItemAsync: (key: string) => Promise.resolve(items.get(key) ?? null),
        setItemAsync: (key: string, value: string) => {
          items.set(key, value);
          return Promise.resolve();
        },
        deleteItemAsync: (key: string) => {
          items.delete(key);
          return Promise.resolve();
        },
      }),
      readToken: () => Promise.resolve(token),
      // The API's own capability for this user's device (POST /v2/devices/push-capability).
      capability: () =>
        Promise.resolve({
          kind: "issued" as const,
          capability: relay.mint("user-1", "device-1").slice("Bearer ".length),
          expiresAt: 0,
        }),
      setRegistration: () => Promise.resolve({ armed: true }),
      clearRegistration: () => Promise.resolve({ cleared: 0 }),
      registerSource: (request) => {
        sources.push(RegisterSourcePushRequest.assert(request));
        return Promise.resolve({ registered: 1, unsupported: 0, loggedOut: 0 });
      },
    };
    expect(await ensurePushRegistration(deps, connection)).toMatchObject({
      kind: "registered",
    });
    // The endpoint the source gets is the relay's public origin, a valid native request.
    const endpoint = new URL((sources[0] as { endpoint: string }).endpoint)
      .pathname;
    expect(endpoint).toMatch(/^\/push\/[A-Za-z0-9_-]{43}$/);

    // A fake source push, encrypted as web push is: the relay forwards its ciphertext.
    const ciphertext = randomBytes(300);
    const pushed = await relay.push(endpoint, ciphertext, {
      "content-encoding": "aes128gcm",
      ttl: "60",
      urgency: "high",
    });
    expect(pushed.status).toBe(201);
    const message = JSON.parse(relay.fcm.calls[0]?.body ?? "").message;
    expect(message.token).toBe(token);
    expect(message.android.priority).toBe("HIGH");
    const data = PushData.assert(message.data);
    expect(data.body).toBe(ciphertext.toString("base64url"));

    // FCM gave the app a new token: the next start rotates it, and pushes follow.
    token = "android-device-token:APA91b_rotated";
    expect(await ensurePushRegistration(deps, connection)).toMatchObject({
      kind: "rotated",
    });
    await relay.push(endpoint, new Uint8Array(), { ttl: "0" });
    const wake = JSON.parse(relay.fcm.calls[1]?.body ?? "").message;
    expect(wake.token).toBe(token);
    expect(PushData.assert(wake.data)).toEqual({
      registration: data.registration,
    });
    expect(await ensurePushRegistration(deps, connection)).toMatchObject({
      kind: "unchanged",
    });
    expect(relay.fcm.calls).toHaveLength(2);
  } finally {
    await relay.close();
  }
});
