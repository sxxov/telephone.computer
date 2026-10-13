import {
  InvalidChatsRequest,
  RegisterChatsResult,
} from "@common/contracts/http/chats";
import { RegisterDeviceResult } from "@common/contracts/http/devices";
import { CHAT_REGISTRATION_MAX } from "@common/contracts/limits";
import { parseResponse } from "@common/contracts/parse-response";
import { CHAT_KEY_DOMAIN } from "@common/contracts/primitives";
import { SourceNetwork } from "@common/contracts/source";
import { digest } from "@server/common/platform/digest";
import { type } from "arktype";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { spawnUploadLocksApi } from "../../support/upload-locks-process";

// The vectors the connector runtime's Go ChatKey is checked against.
const Vectors = type({
  vectors: type({
    name: "string",
    network: SourceNetwork,
    accountId: "string",
    conversationId: "string",
    chatKey: "string",
  }).array(),
});
const vectors = Vectors.assert(
  JSON.parse(
    await readFile(
      new URL("../../fixtures/chat-key.json", import.meta.url),
      "utf8",
    ),
  ),
).vectors;
const identities = vectors.map((vector) => ({
  network: vector.network,
  accountId: vector.accountId,
  conversationId: vector.conversationId,
}));

let api: Awaited<ReturnType<typeof spawnUploadLocksApi>>;
type Caller = Awaited<ReturnType<typeof api.session>>;

beforeAll(async () => {
  api = await spawnUploadLocksApi();
});

afterAll(async () => {
  await api.cleanup();
});

async function deviceSession(userIndex: number, installationId: string) {
  const request = await api.session(userIndex);
  const response = await request("/v2/devices", { installationId });
  const device = parseResponse(RegisterDeviceResult, await response.json());
  if (device instanceof type.errors || device.kind !== "registered")
    throw new Error("Expected a registered device");
  return { request, deviceId: device.deviceId };
}

async function register(request: Caller, chats: readonly unknown[]) {
  const response = await request("/v2/chats", { chats }, "PUT");
  const result = parseResponse(RegisterChatsResult, await response.json());
  if (result instanceof type.errors) throw new Error("Invalid chats response");
  return { status: response.status, result };
}

function rowsOf(ownerId: string) {
  return Promise.all([
    api.control.db
      .selectFrom("chats")
      .selectAll()
      .where("owner_tenant_id", "=", ownerId)
      .orderBy("chat_key")
      .execute(),
    api.control.db
      .selectFrom("source_accounts")
      .selectAll()
      .where("user_id", "=", ownerId)
      .orderBy("account_id")
      .execute(),
  ]);
}

test("registration returns the device's chat keys and a retry changes nothing", async () => {
  const owner = await deviceSession(0, "chats-owner-phone");
  const ownerId = api.users[0]!.userId;
  const [seededChats] = await rowsOf(ownerId);
  const realm = {
    network: "facebook_messenger" as const,
    accountId: "100000000000001",
    realmId: "page-7",
    conversationId: "200000000000003",
  };
  const batch = [...identities, realm, identities[0]!];
  const first = await register(owner.request, batch);
  expect(first.status).toBe(200);
  const expected = [
    ...vectors.map((vector) => ({ chatKey: vector.chatKey })),
    {
      chatKey: digest(CHAT_KEY_DOMAIN, [
        realm.network,
        realm.accountId,
        realm.realmId,
        realm.conversationId,
      ]),
    },
    { chatKey: vectors[0]!.chatKey },
  ];
  expect(first.result).toEqual({ kind: "registered", items: expected });
  const [chats, accounts] = await rowsOf(ownerId);
  expect(chats).toHaveLength(seededChats.length + vectors.length + 1);
  expect(
    chats.find((chat) => chat.chat_key === expected[vectors.length]!.chatKey),
  ).toMatchObject({
    network: realm.network,
    account_id: realm.accountId,
    realm_id: realm.realmId,
    conversation_id: realm.conversationId,
  });
  const distinct = new Set(
    batch.map((chat) => `${chat.network}\u0000${chat.accountId}`),
  );
  expect(accounts).toHaveLength(distinct.size);

  const retry = await register(owner.request, batch);
  expect(retry).toEqual(first);
  expect(await rowsOf(ownerId)).toEqual([chats, accounts]);

  // A registered chat is known to the upload-lock route; it is not assigned.
  const lock = await owner.request(
    `/v2/chats/${vectors[1]!.chatKey}/upload-lock`,
    {},
  );
  expect(lock.status).toBe(403);
  expect(await lock.json()).toEqual({ kind: "not_entitled" });
});

test("another user's chats and accounts are never written; unregistered and revoked devices are refused", async () => {
  const ownerId = api.users[0]!.userId;
  const owner = await deviceSession(0, "chats-shared-owner-phone");
  await register(owner.request, identities.slice(0, 2));
  const before = await rowsOf(ownerId);

  // The same identities from another user's phone register as that user's own.
  const otherId = api.users[2]!.userId;
  const other = await deviceSession(2, "chats-other-phone");
  const registered = await register(other.request, identities.slice(0, 2));
  expect(registered.result).toEqual({
    kind: "registered",
    items: vectors.slice(0, 2).map((vector) => ({ chatKey: vector.chatKey })),
  });
  expect(await rowsOf(ownerId)).toEqual(before);
  const [otherChats, otherAccounts] = await rowsOf(otherId);
  expect(
    otherChats.filter((chat) => chat.chat_key === vectors[0]!.chatKey),
  ).toEqual([expect.objectContaining({ owner_tenant_id: otherId })]);
  expect(otherAccounts.map((account) => account.account_id)).toEqual([
    identities[0]!.accountId,
  ]);

  // A request cannot name the owner; the tenant comes from the session (T05).
  const forged = await other.request(
    "/v2/chats",
    { chats: identities.slice(0, 1), ownerTenantId: ownerId },
    "PUT",
  );
  expect(forged.status).toBe(400);
  expect(parseResponse(InvalidChatsRequest, await forged.json())).toEqual({
    kind: "invalid_request",
  });

  const unbound = await api.session(1);
  const missing = await register(unbound, identities.slice(0, 1));
  expect(missing).toEqual({
    status: 409,
    result: { kind: "device_registration_required" },
  });
  const revoked = await deviceSession(1, "chats-revoked-phone");
  await api.control.db
    .updateTable("devices")
    .set({ revoked_at: 1000 })
    .where("id", "=", revoked.deviceId)
    .execute();
  expect(await register(revoked.request, identities.slice(0, 1))).toEqual({
    status: 409,
    result: { kind: "device_registration_required" },
  });
  expect(await rowsOf(api.users[1]!.userId)).toEqual([[], []]);
  const anonymous = await api.anonymous(
    "/v2/chats",
    { chats: identities.slice(0, 1) },
    "PUT",
  );
  expect(anonymous.status).toBe(401);
  await anonymous.arrayBuffer();
});

test("one request carries at most one page of chats", async () => {
  const owner = await deviceSession(2, "chats-bound-phone");
  const page = Array.from(
    { length: CHAT_REGISTRATION_MAX + 1 },
    (_, index) => ({
      network: "whatsapp",
      accountId: "60199999999",
      conversationId: `bound-${index}@s.whatsapp.net`,
    }),
  );
  const full = await register(owner.request, page.slice(0, -1));
  expect(full.status).toBe(200);
  if (full.result.kind !== "registered") throw new Error("Expected chat keys");
  expect(full.result.items).toHaveLength(CHAT_REGISTRATION_MAX);
  for (const body of [
    { chats: page },
    { chats: [] },
    { chats: [{ ...page[0]!, title: "Family" }] },
    { chats: [{ ...page[0]!, network: "telegram" }] },
  ]) {
    const response = await owner.request("/v2/chats", body, "PUT");
    expect(response.status).toBe(400);
    expect(parseResponse(InvalidChatsRequest, await response.json())).toEqual({
      kind: "invalid_request",
    });
  }
  const query = await owner.request(
    "/v2/chats?cursor=1",
    { chats: page.slice(0, 1) },
    "PUT",
  );
  expect(query.status).toBe(400);
  await query.arrayBuffer();
  const stored = await api.control.db
    .selectFrom("chats")
    .select("conversation_id")
    .where("owner_tenant_id", "=", api.users[2]!.userId)
    .where("account_id", "=", "60199999999")
    .execute();
  expect(stored).toHaveLength(CHAT_REGISTRATION_MAX);
});
