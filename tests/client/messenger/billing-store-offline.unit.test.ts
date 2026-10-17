import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { StorePort } from "../../../packages/client/messenger/src/features/billing/store";

// A device whose store cannot be reached (no Play Store, a simulator without StoreKit): the connection error goes
// to the error reporter once, and purchases answer unavailable and hold nothing. The connection is made once per
// run of the app, so this has its own file.
const source = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/features/billing/expo-iap-store.ts",
    import.meta.url,
  ),
);
const resolve = (name: string) => realpathSync(Bun.resolveSync(name, source));
const reported: unknown[] = [];
let connections = 0;
const unused = () => {
  throw new Error("Not reached without a connection");
};
await mock.module(resolve("expo-iap"), () => ({
  ErrorCode: {},
  fetchProducts: unused,
  finishTransaction: unused,
  getAvailablePurchases: unused,
  purchaseErrorListener: unused,
  purchaseUpdatedListener: unused,
  requestPurchase: unused,
  showManageSubscriptionsIOS: unused,
  deepLinkToSubscriptions: unused,
  initConnection: () => {
    connections++;
    return Promise.reject(new Error("no store"));
  },
}));
await mock.module(resolve("@sentry/react-native"), () => ({
  captureException: (error: unknown) => reported.push(error),
}));
const { createExpoIapStore } = (await import(source)) as {
  createExpoIapStore: (platform: "ios" | "android") => StorePort;
};

test("a store that cannot connect is unavailable, reported once, and holds nothing", async () => {
  const store = createExpoIapStore("android");
  expect(
    await store.purchase({
      productId: "space1",
      basePlan: "personal",
      accountId: "user-1",
    }),
  ).toEqual({ kind: "unavailable" });
  expect(await store.held(new Set(["space1"]))).toEqual([]);
  expect(
    await store.prices([{ productId: "space1", basePlan: "personal" }]),
  ).toEqual(new Map());
  expect(connections).toBe(1);
  expect(reported).toHaveLength(1);
});
