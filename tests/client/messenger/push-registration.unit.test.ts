import { describe, expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import {
  ensurePushRegistration,
  perNetwork,
  registrationStore,
  removePushRegistration,
  type PushDeps,
} from "../../../packages/client/messenger/src/features/push/registration";
import {
  createRelayClient,
  parseRelayOrigin,
  type RelayFetch,
} from "../../../packages/client/messenger/src/features/push/relay";

type StoredRegistration = Parameters<PushDeps["store"]["write"]>[1];

const RELAY = "https://relay.trycloudflare.example";
const MANAGE = "m".repeat(43);
const connection: LocalConnection = {
  version: 1,
  network: "whatsapp",
  connectionId: "connection-1",
  generation: "generation-1",
};

type Sent = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
};

/** A relay answering from a queue of (status, body) pairs, recording each request. */
function fakeRelay(
  origin: string,
  answers: wr<([number, unknown] | "offline")[]>,
) {
  const sent: Sent[] = [];
  const fetch: RelayFetch = (url, init) => {
    sent.push({
      url,
      method: init.method,
      headers: { ...init.headers },
      ...(init.body === undefined ? {} : { body: init.body }),
    });
    const answer = answers.shift();
    if (answer === undefined)
      throw new Error(`unexpected relay request ${init.method} ${url}`);
    // fetch rejects with a TypeError when the origin does not answer.
    if (answer === "offline")
      return Promise.reject(new TypeError("Network request failed"));
    return Promise.resolve(
      new Response(JSON.stringify(answer[1]), { status: answer[0] }),
    );
  };
  return { client: createRelayClient(origin, fetch), sent };
}

function memorySecrets() {
  const items = new Map<string, string>();
  return {
    items,
    getItemAsync: (key: string) => Promise.resolve(items.get(key) ?? null),
    setItemAsync: (key: string, value: string) => {
      items.set(key, value);
      return Promise.resolve();
    },
    deleteItemAsync: (key: string) => {
      items.delete(key);
      return Promise.resolve();
    },
  };
}

function setup(
  answers: wr<([number, unknown] | "offline")[]>,
  options: {
    token?: string | null;
    stored?: StoredRegistration;
    origin?: string;
    capability?: string;
    source?: { registered: number; unsupported: number; loggedOut: number };
  } = {},
) {
  const relay = fakeRelay(options.origin ?? RELAY, answers);
  const secrets = memorySecrets();
  const store = registrationStore(secrets);
  if (options.stored !== undefined)
    secrets.items.set(
      "telephone-computer_push_whatsapp",
      JSON.stringify(options.stored),
    );
  const native: unknown[] = [];
  const deps: PushDeps = {
    relay: relay.client,
    store,
    readToken: () =>
      Promise.resolve(
        options.token === undefined ? "fcm-token-1" : options.token,
      ),
    capability: () =>
      Promise.resolve(
        options.capability === undefined
          ? {
              kind: "issued" as const,
              capability: "claims.signature",
              expiresAt: 1,
            }
          : { kind: options.capability as "device_required" },
      ),
    setRegistration: (request) => {
      native.push({ setRegistration: request });
      return Promise.resolve({ armed: true });
    },
    clearRegistration: (request) => {
      native.push({ clearRegistration: request });
      return Promise.resolve({ cleared: 1 });
    },
    registerSource: (request) => {
      native.push({ registerSource: request });
      return Promise.resolve(
        options.source ?? { registered: 1, unsupported: 0, loggedOut: 0 },
      );
    },
  };
  return { deps, sent: relay.sent, store, secrets, native };
}

const created = (id: string) =>
  [
    201,
    {
      kind: "registered",
      registrationId: id,
      endpoint: `${RELAY}/push/${"e".repeat(43)}`,
      manageToken: MANAGE,
    },
  ] as [number, unknown];

const stored = (
  overrides: Partial<StoredRegistration> = {},
): StoredRegistration => ({
  relayOrigin: RELAY,
  registrationId: "registration-1",
  manageToken: MANAGE,
  endpoint: `${RELAY}/push/${"e".repeat(43)}`,
  token: "fcm-token-1",
  ...overrides,
});

describe("push registration", () => {
  test("registers a new phone with a capability, tells the native receiver and the source", async () => {
    const run = setup([created("registration-1")]);
    expect(await ensurePushRegistration(run.deps, connection)).toEqual({
      kind: "registered",
      armed: true,
      sourceRegistered: 1,
      sourceLoggedOut: 0,
    });
    expect(run.sent).toHaveLength(1);
    expect(run.sent[0]?.url).toBe(`${RELAY}/v2/registrations`);
    expect(run.sent[0]?.headers.authorization).toBe("Bearer claims.signature");
    expect(JSON.parse(run.sent[0]?.body ?? "")).toEqual({
      network: "whatsapp",
      destination: { platform: "fcm", token: "fcm-token-1" },
    });
    expect(await run.store.read("whatsapp")).toEqual(stored());
    expect(run.native).toEqual([
      {
        setRegistration: {
          network: "whatsapp",
          registrationId: "registration-1",
        },
      },
      {
        registerSource: {
          network: "whatsapp",
          connectionId: "connection-1",
          generation: "generation-1",
          endpoint: stored().endpoint,
        },
      },
    ]);
  });

  test("an unchanged token is confirmed with the relay; a new token rotates it", async () => {
    const unchanged = setup([[200, { kind: "rotated" }]], { stored: stored() });
    expect(
      await ensurePushRegistration(unchanged.deps, connection),
    ).toMatchObject({ kind: "unchanged" });
    expect(unchanged.sent.map((request: r<Sent>) => request.method)).toEqual([
      "PUT",
    ]);
    expect(JSON.parse(unchanged.sent[0]?.body ?? "")).toEqual({
      destination: { platform: "fcm", token: "fcm-token-1" },
    });
    const rotated = setup([[200, { kind: "rotated" }]], {
      stored: stored(),
      token: "fcm-token-2",
    });
    expect(
      await ensurePushRegistration(rotated.deps, connection),
    ).toMatchObject({ kind: "rotated" });
    expect(rotated.sent[0]).toMatchObject({
      method: "PUT",
      url: `${RELAY}/v2/registrations/registration-1`,
    });
    expect(rotated.sent[0]?.headers.authorization).toBe(`Bearer ${MANAGE}`);
    expect((await rotated.store.read("whatsapp"))?.token).toBe("fcm-token-2");
  });

  test("a registration the relay revoked, or one on an ended tunnel, registers again", async () => {
    const revoked = setup(
      [[410, { kind: "registration_revoked" }], created("registration-2")],
      {
        stored: stored(),
        token: "fcm-token-2",
      },
    );
    expect(
      await ensurePushRegistration(revoked.deps, connection),
    ).toMatchObject({ kind: "registered" });
    expect((await revoked.store.read("whatsapp"))?.registrationId).toBe(
      "registration-2",
    );
    // The old tunnel no longer answers; the configured relay gets a new registration.
    const moved = setup(["offline", created("registration-3")], {
      stored: stored({ relayOrigin: "https://old.trycloudflare.example" }),
    });
    expect(await ensurePushRegistration(moved.deps, connection)).toMatchObject({
      kind: "registered",
    });
    expect(moved.sent.map((request: r<Sent>) => request.method)).toEqual([
      "DELETE",
      "POST",
    ]);
    expect((await moved.store.read("whatsapp"))?.relayOrigin).toBe(RELAY);
  });

  test("a registration revoked with its device registers again with the same token", async () => {
    // The API revoked this device (P3-14) and the relay revoked its registrations; the phone signed in again.
    const run = setup(
      [[410, { kind: "registration_revoked" }], created("registration-2")],
      { stored: stored() },
    );
    expect(await ensurePushRegistration(run.deps, connection)).toMatchObject({
      kind: "registered",
    });
    expect(run.sent.map((request: r<Sent>) => request.method)).toEqual([
      "PUT",
      "POST",
    ]);
    expect((await run.store.read("whatsapp"))?.registrationId).toBe(
      "registration-2",
    );
  });

  test("accounts the source logged out are reported, not failed", async () => {
    const run = setup([created("registration-1")], {
      source: { registered: 0, unsupported: 0, loggedOut: 1 },
    });
    expect(await ensurePushRegistration(run.deps, connection)).toEqual({
      kind: "registered",
      armed: true,
      sourceRegistered: 0,
      sourceLoggedOut: 1,
    });
  });

  test("no Firebase, no capability or a refused relay leave the phone unregistered", async () => {
    const noFirebase = setup([], { token: null });
    expect(await ensurePushRegistration(noFirebase.deps, connection)).toEqual({
      kind: "push_unavailable",
    });
    const noDevice = setup([], { capability: "device_required" });
    expect(await ensurePushRegistration(noDevice.deps, connection)).toEqual({
      kind: "not_registered",
      reason: "device_required",
    });
    const noFcm = setup([[409, { kind: "platform_unavailable" }]]);
    expect(await ensurePushRegistration(noFcm.deps, connection)).toEqual({
      kind: "not_registered",
      reason: "platform_unavailable",
    });
    expect(noFcm.native).toHaveLength(0);
    expect(await noFcm.store.read("whatsapp")).toBeNull();
  });

  test("relay failures and unknown answers throw for the next start to retry", async () => {
    await expect(
      ensurePushRegistration(setup([[503, {}]]).deps, connection),
    ).rejects.toThrow("Notification relay answer unusable");
    await expect(
      ensurePushRegistration(
        setup([[201, { kind: "something_new" }]]).deps,
        connection,
      ),
    ).rejects.toThrow("Notification relay answer unusable");
    const broken = createRelayClient(RELAY, () =>
      Promise.resolve(new Response("<html>", { status: 200 })),
    );
    await expect(broken.revoke("registration-1", MANAGE)).rejects.toThrow(
      "Notification relay answer unusable",
    );
  });

  test("the keychain record survives a restart and an unreadable one registers again", async () => {
    const secrets = memorySecrets();
    const store = registrationStore(secrets);
    await store.write("whatsapp", stored());
    expect(await registrationStore(secrets).read("whatsapp")).toEqual(stored());
    secrets.items.set("telephone-computer_push_whatsapp", "{not json");
    expect(await store.read("whatsapp")).toBeNull();
    secrets.items.set(
      "telephone-computer_push_whatsapp",
      JSON.stringify({ registrationId: "x" }),
    );
    expect(await store.read("whatsapp")).toBeNull();
  });

  test("the relay origin is HTTPS, or HTTP on this machine only", () => {
    expect(parseRelayOrigin(undefined)).toBeNull();
    expect(parseRelayOrigin("")).toBeNull();
    expect(parseRelayOrigin("https://abc.trycloudflare.com/")).toBe(
      "https://abc.trycloudflare.com",
    );
    expect(parseRelayOrigin("http://127.0.0.1:8790")).toBe(
      "http://127.0.0.1:8790",
    );
    for (const refused of [
      "http://relay.example",
      "https://u:p@relay.example",
      "https://relay.example/path",
      "https://relay.example/?q=1",
    ])
      expect(() => parseRelayOrigin(refused)).toThrow(
        "Invalid EXPO_PUBLIC_RELAY_URL",
      );
  });
});

test("registrations of one network run one at a time; other networks do not wait", async () => {
  const queue = perNetwork();
  const order: string[] = [];
  const first = Promise.withResolvers<void>();
  const a = queue("whatsapp", async () => {
    order.push("whatsapp 1 starts");
    await first.promise;
    order.push("whatsapp 1 ends");
    throw new Error("relay down");
  });
  const b = queue("whatsapp", async () => {
    order.push("whatsapp 2 starts");
    return 2;
  });
  const c = queue("instagram", async () => {
    order.push("instagram starts");
    return 3;
  });
  expect(await c).toBe(3);
  first.resolve();
  await expect(a).rejects.toThrow("relay down");
  expect(await b).toBe(2);
  expect(order).toEqual([
    "whatsapp 1 starts",
    "instagram starts",
    "whatsapp 1 ends",
    "whatsapp 2 starts",
  ]);
});

describe("removing a registration (M10)", () => {
  test("the relay revokes it with its manage token and the phone forgets it", async () => {
    const run = setup([[200, { kind: "revoked" }]], { stored: stored() });
    expect(await removePushRegistration(run.deps, "whatsapp")).toBe("removed");
    expect(run.sent).toHaveLength(1);
    expect(run.sent[0]?.method).toBe("DELETE");
    expect(run.sent[0]?.url).toBe(`${RELAY}/v2/registrations/registration-1`);
    expect(run.sent[0]?.headers.authorization).toBe(`Bearer ${MANAGE}`);
    expect(await run.store.read("whatsapp")).toBeNull();
    // The native receiver forgot the network's registrations too.
    expect(run.native).toEqual([
      { clearRegistration: { network: "whatsapp" } },
    ]);
  });

  test("a registration the relay already revoked, and one with none stored, leave nothing behind", async () => {
    const gone = setup([[200, { kind: "registration_revoked" }]], {
      stored: stored(),
    });
    expect(await removePushRegistration(gone.deps, "whatsapp")).toBe("removed");
    expect(await gone.store.read("whatsapp")).toBeNull();
    const none = setup([]);
    expect(await removePushRegistration(none.deps, "whatsapp")).toBe("none");
    expect(none.sent).toEqual([]);
    expect(none.native).toEqual([
      { clearRegistration: { network: "whatsapp" } },
    ]);
  });

  test("a relay that cannot be reached keeps the stored registration for the next link", async () => {
    const run = setup(["offline"], { stored: stored() });
    await expect(removePushRegistration(run.deps, "whatsapp")).rejects.toThrow(
      TypeError,
    );
    expect(await run.store.read("whatsapp")).toEqual(stored());
    // The native record is local and went first, so a relay that is down does not keep it.
    expect(run.native).toEqual([
      { clearRegistration: { network: "whatsapp" } },
    ]);
  });

  test("a registration made on another relay is forgotten without calling this one", async () => {
    const run = setup([], {
      stored: stored({ relayOrigin: "https://old.relay.example" }),
    });
    expect(await removePushRegistration(run.deps, "whatsapp")).toBe("removed");
    expect(run.sent).toEqual([]);
    expect(await run.store.read("whatsapp")).toBeNull();
  });
});
