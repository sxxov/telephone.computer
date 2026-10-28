import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  createApiClient,
  type ApiFetch,
} from "../../../packages/client/messenger/src/api/client";
import { routes } from "../../../packages/client/messenger/src/api/routes";
import { createSessionCookies } from "../../../packages/client/messenger/src/auth/session";
import {
  readDevicesWithin,
  revokeDevice,
  type Device,
} from "../../../packages/client/messenger/src/features/account/devices";
import { changeRegisteredSelection } from "../../../packages/client/messenger/src/features/groups/registration";
import { requestGroup } from "../../../packages/client/messenger/src/features/groups/requests";
import { entriesOf } from "../../support/change-feed";
import { spawnAuthApi } from "../../support/auth-harness-process";
import { createAuthHttpClient } from "../../support/auth-http-client";
import { signInBody } from "../../support/fake-provider";
import {
  groupUser,
  seedGroupGrant,
  seedGroupUsers,
} from "../../support/groups-fixture";
import { registerPhone } from "./register-phone.support";

// A revoked phone signs in again as a new device (P3-14), against the real API: the revoked row
// stays revoked and its id is never reused. The sync service registers the device (C131); here the
// test plays it: register, and on `device_revoked` forget the id and register once more.

let api: Awaited<ReturnType<typeof spawnAuthApi>>;
let http: ReturnType<typeof createAuthHttpClient>;
let users: Awaited<ReturnType<typeof seedGroupUsers>>;

beforeAll(async () => {
  api = await spawnAuthApi();
  const ca = await Bun.file(
    fileURLToPath(
      new URL("../../support/auth-tls/ca-cert.pem", import.meta.url),
    ),
  ).text();
  http = createAuthHttpClient(ca);
  users = await seedGroupUsers(api.control, 1);
});

afterAll(async () => {
  http.close();
  await api.cleanup();
});

const httpsFetch: ApiFetch = (url, init) =>
  http.request(new URL(url), {
    method: init.method,
    headers: { ...init.headers },
    ...(init.body === undefined ? {} : { body: init.body }),
  });

// A chat as the phone lists it, keyed by the connector runtime's Go ChatKey.
const vector = (
  JSON.parse(
    await readFile(
      new URL("../../fixtures/chat-key.json", import.meta.url),
      "utf8",
    ),
  ) as {
    vectors: {
      network: string;
      accountId: string;
      conversationId: string;
      chatKey: string;
    }[];
  }
).vectors.find((each) => each.network === "whatsapp")!;
const phoneChat = {
  chatKey: vector.chatKey,
  chat: {
    network: "whatsapp" as const,
    accountId: vector.accountId,
    conversationId: vector.conversationId,
  },
};

/** One phone: its session store, and an installation id it keeps until it forgets it. */
function phone(name: string) {
  const stored = new Map<string, string>();
  const cookies = createSessionCookies(
    {
      getItemAsync: async (key: string) => stored.get(key) ?? null,
      setItemAsync: async (key: string, value: string) => {
        stored.set(key, value);
      },
      deleteItemAsync: async (key: string) => {
        stored.delete(key);
      },
    },
    api.origin,
    Date.now,
  );
  const client = createApiClient({
    origin: api.origin,
    appVersion: "1.2.3",
    fetch: httpsFetch,
    cookies,
    onEvent: () => undefined,
  });
  let generation = 0;
  const installation = {
    read: async () => `${name}-installation-${generation}`,
    forget: async () => {
      generation += 1;
    },
  };
  return {
    client,
    installation,
    local: {
      forgetSession: () => cookies.clear(),
      forgetInstallation: installation.forget,
    },
    signIn: async () => {
      const result = await client.call(
        routes.signInSocial,
        await signInBody(groupUser(users[0]!.email)),
      );
      expect(result).toMatchObject({ kind: "response", status: 200 });
    },
  };
}

type Phone = ReturnType<typeof phone>;

/** What the sync service does for a signed-in phone: registers it, under a fresh id once the account revoked its id. */
async function registerDevice(device: r<Phone>): Promise<void> {
  const first = await registerPhone(
    device.client,
    await device.installation.read(),
  );
  if (first.kind !== "device_revoked") return;
  await device.installation.forget();
  const again = await registerPhone(
    device.client,
    await device.installation.read(),
  );
  expect(again.kind).toBe("registered");
}

/** Shares the phone's chat with the group, once the phone is registered. */
async function share(device: r<Phone>, groupId: string) {
  await registerDevice(device);
  return changeRegisteredSelection(
    device.client,
    groupId,
    { kind: "assign", chatKey: phoneChat.chatKey },
    [phoneChat],
    () => undefined,
  );
}

async function devicesOf(device: r<Phone>): Promise<readonly Device[]> {
  return (await readDevicesWithin(device.client, null)).items;
}

function rows() {
  return api.control.db
    .selectFrom("devices")
    .select(["id", "installation_id", "revoked_at"])
    .orderBy("id")
    .execute();
}

test("a phone that revoked itself, or was revoked, signs in again as a new device; the old rows stay revoked", async () => {
  const userId = users[0]!.userId;
  await seedGroupGrant(api.control, userId, "grant-revocation");
  const first = phone("first");
  const second = phone("second");
  await first.signIn();
  await second.signIn();
  const created = await requestGroup(first.client, {
    operationId: "revocation-group",
    name: "Revocation",
  });
  if (created.kind !== "created") throw new Error(created.kind);
  const { groupId } = created;
  expect(await share(first, groupId)).toBe("changed");
  expect(await share(second, groupId)).toBe("existing");
  const [firstDevice, secondDevice] = await devicesOf(first);
  expect(firstDevice).toMatchObject({ current: true });
  expect(secondDevice).toMatchObject({ current: false });

  // The first phone revokes itself: it forgets its session and its installation id.
  expect(await revokeDevice(first.client, firstDevice!, first.local)).toBe(
    "revoked",
  );
  expect(await first.client.call(routes.me, undefined)).toEqual({
    kind: "unauthenticated",
  });
  // The second is revoked from the first's new sign-in, and learns it with a 401.
  await first.signIn();
  expect(await share(first, groupId)).toBe("existing");
  const renewed = (await devicesOf(first)).find((device) => device.current);
  expect(await revokeDevice(first.client, secondDevice!, first.local)).toBe(
    "revoked",
  );
  expect(await second.client.call(routes.me, undefined)).toEqual({
    kind: "unauthenticated",
  });
  // Signed in again, its registration answers device_revoked once; it forgets the id and registers anew.
  await second.signIn();
  expect(await share(second, groupId)).toBe("existing");

  const devices = await devicesOf(first);
  expect(devices.map((device) => device.current)).toEqual([true, false]);
  const ids = [firstDevice!.deviceId, secondDevice!.deviceId];
  expect(devices[0]!.deviceId).toBe(renewed!.deviceId);
  for (const device of devices) expect(ids).not.toContain(device.deviceId);
  expect(await entriesOf(api.control, userId)).toEqual([
    { kind: "group_members", groupId },
    { kind: "group_entitlement", groupId },
    { kind: "group_chats", groupId },
    { kind: "device_revoked", deviceId: firstDevice!.deviceId },
    { kind: "device_revoked", deviceId: secondDevice!.deviceId },
  ]);
  const stored = await rows();
  expect(
    stored.map((row) => [row.installation_id, row.revoked_at !== null]),
  ).toEqual([
    ["first-installation-0", true],
    ["second-installation-0", true],
    ["first-installation-1", false],
    ["second-installation-1", false],
  ]);
}, 60_000);
