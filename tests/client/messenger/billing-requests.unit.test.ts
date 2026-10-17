import { expect, test } from "bun:test";
import {
  readSubscriptions,
  restorePurchases,
  submitPurchase,
  submitPurchaseForSpace,
} from "../../../packages/client/messenger/src/features/billing/requests";
import { scriptedClient } from "./api.support";

// The billing calls over a scripted server (P3-19): the app reads the server's answers by their declared fields
// and by `parseResponse`, so a field or a kind a newer server adds does not break an installed app.
const view = {
  subscriptionId: "sub-1",
  store: "app_store",
  productId: "space1.personal",
  plan: "personal",
  slot: 1,
  state: "active",
  accessUntil: 5000,
  pendingPlan: null,
  groupId: null,
  spaceAvailable: true,
} as const;
const proof = { store: "app_store", signedTransaction: "a.b.c" } as const;

test("a purchase is sent as the store gave it and its answer is read by its declared fields", async () => {
  const { client, sent } = scriptedClient(() =>
    Response.json({
      kind: "verified",
      subscription: { ...view, nextField: 1 },
      extra: true,
    }),
  );
  expect(await submitPurchase(client, proof)).toEqual({
    kind: "verified",
    subscription: view,
  });
  expect(sent).toEqual([
    {
      url: "https://api.example.test/v2/billing/purchases",
      method: "POST",
      body: JSON.stringify({ purchase: proof }),
    },
  ]);
});

test("a purchase for a paused Space names the Space, and reads the server's answer the same way", async () => {
  const funded = scriptedClient(() =>
    Response.json({ kind: "verified", subscription: view }),
  );
  expect(await submitPurchaseForSpace(funded.client, proof, "space-1")).toEqual(
    {
      kind: "verified",
      subscription: view,
    },
  );
  expect(funded.sent).toEqual([
    {
      url: "https://api.example.test/v2/billing/purchases",
      method: "POST",
      body: JSON.stringify({ purchase: proof, groupId: "space-1" }),
    },
  ]);
  const refused = scriptedClient(() =>
    Response.json({ kind: "group_not_billable" }, { status: 409 }),
  );
  expect(
    await submitPurchaseForSpace(refused.client, proof, "space-1"),
  ).toEqual({ kind: "group_not_billable" });
});

test.each([
  [200, { kind: "pending" }],
  [422, { kind: "refused", reason: "wrong_account" }],
  [409, { kind: "unavailable" }],
  [409, { kind: "group_not_billable" }],
] as const)("%d reads as %j", async (status, body) => {
  const { client } = scriptedClient(() => Response.json(body, { status }));
  expect(await submitPurchase(client, proof)).toEqual(body);
});

test("a kind a newer server adds, or a failed request, is an error and not a guess", async () => {
  const newer = scriptedClient(() =>
    Response.json({ kind: "teapot" }, { status: 200 }),
  );
  await expect(submitPurchase(newer.client, proof)).rejects.toThrow(
    "invalid_response",
  );
  const failed = scriptedClient(() =>
    Response.json(
      { kind: "internal_error", requestId: "r-1" },
      { status: 500 },
    ),
  );
  await expect(submitPurchase(failed.client, proof)).rejects.toThrow(
    "internal_error",
  );
});

test("a restore sends what the store holds and reads one answer for each in order", async () => {
  const held = [
    proof,
    { store: "google_play", purchaseToken: "token" },
  ] as const;
  const { client, sent } = scriptedClient(() =>
    Response.json({
      kind: "restored",
      results: [
        { kind: "verified", subscription: view },
        { kind: "refused", reason: "invalid_proof" },
      ],
    }),
  );
  expect(await restorePurchases(client, held)).toEqual([
    { kind: "verified", subscription: view },
    { kind: "refused", reason: "invalid_proof" },
  ]);
  expect(JSON.parse(sent[0]!.body!)).toEqual({ purchases: held });
});

test("the subscriptions are read as the server lists them", async () => {
  const { client, sent } = scriptedClient(() =>
    Response.json({ kind: "subscriptions", items: [view], next: null }),
  );
  expect(await readSubscriptions(client)).toEqual([view]);
  expect(sent[0]).toMatchObject({
    url: "https://api.example.test/v2/billing/subscriptions?limit=100",
    method: "GET",
  });
});
