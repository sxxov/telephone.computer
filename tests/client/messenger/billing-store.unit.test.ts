import { beforeEach, expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { StorePort } from "../../../packages/client/messenger/src/features/billing/store";

// The native store through expo-iap (P3-19, C129), with the library replaced by a fake that records its calls and
// lets a test fire the purchase and error events the native modules would.
const source = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/features/billing/expo-iap-store.ts",
    import.meta.url,
  ),
);
const resolve = (name: string) => realpathSync(Bun.resolveSync(name, source));

type Fired = { remove: () => void };
type PurchaseEvent = Record<string, unknown>;
type Listener<T> = (event: T) => void;
const native = {
  connected: true,
  calls: [] as [string, unknown][],
  products: [] as unknown[],
  available: [] as PurchaseEvent[],
  purchaseListeners: new Set<Listener<PurchaseEvent>>(),
  errorListeners: new Set<Listener<{ code?: string }>>(),
  /** What requestPurchase does: fires an event, or rejects. */
  onRequest: (() => Promise.resolve()) as () => Promise<void>,
};
function reset() {
  native.connected = true;
  native.calls = [];
  native.products = [];
  native.available = [];
  native.purchaseListeners.clear();
  native.errorListeners.clear();
  native.onRequest = () => Promise.resolve();
}
await mock.module(resolve("expo-iap"), () => ({
  ErrorCode: {
    UserCancelled: "user-cancelled",
    Pending: "pending",
    DeferredPayment: "deferred-payment",
    AlreadyOwned: "already-owned",
    DuplicatePurchase: "duplicate-purchase",
    BillingUnavailable: "billing-unavailable",
    IapNotAvailable: "iap-not-available",
    ItemUnavailable: "item-unavailable",
    SkuNotFound: "sku-not-found",
    EmptySkuList: "empty-sku-list",
    FeatureNotSupported: "feature-not-supported",
  },
  initConnection: () => Promise.resolve(native.connected),
  fetchProducts: (request: unknown) => {
    native.calls.push(["fetchProducts", request]);
    return Promise.resolve(native.products);
  },
  getAvailablePurchases: () => Promise.resolve(native.available),
  finishTransaction: (args: unknown) => {
    native.calls.push(["finishTransaction", args]);
    return Promise.resolve();
  },
  purchaseUpdatedListener: (listener: Listener<PurchaseEvent>): Fired => {
    native.purchaseListeners.add(listener);
    return { remove: () => native.purchaseListeners.delete(listener) };
  },
  purchaseErrorListener: (listener: Listener<{ code?: string }>): Fired => {
    native.errorListeners.add(listener);
    return { remove: () => native.errorListeners.delete(listener) };
  },
  requestPurchase: (request: unknown) => {
    native.calls.push(["requestPurchase", request]);
    return native.onRequest();
  },
}));
await mock.module(resolve("@sentry/react-native"), () => ({
  captureException: () => undefined,
}));
const { createExpoIapStore } = (await import(source)) as {
  createExpoIapStore: (platform: "ios" | "android") => StorePort;
};

const REQUEST = { productId: "space.monthly", accountId: "user-1" };
const fire = (event: r<PurchaseEvent>) => {
  for (const listener of [...native.purchaseListeners]) listener(event);
};
const fail = (code: string) => {
  for (const listener of [...native.errorListeners]) listener({ code });
};
beforeEach(reset);

test("on iOS the purchase is tagged with the account id, and the signed transaction is the proof, finished on request", async () => {
  native.products = [{ id: "space.monthly" }];
  native.onRequest = () => {
    const purchase = {
      productId: "space.monthly",
      purchaseState: "purchased",
      purchaseToken: "signed.jws.token",
    };
    fire({
      productId: "other",
      purchaseToken: "x",
      purchaseState: "purchased",
    });
    fire(purchase);
    return Promise.resolve();
  };
  const store = createExpoIapStore("ios");
  const result = await store.purchase(REQUEST);
  expect(result).toMatchObject({
    kind: "purchased",
    proof: { store: "app_store", signedTransaction: "signed.jws.token" },
  });
  expect(native.calls[1]).toEqual([
    "requestPurchase",
    {
      type: "subs",
      request: { apple: { sku: "space.monthly", appAccountToken: "user-1" } },
    },
  ]);
  // Both listeners are gone once the purchase is answered.
  expect(native.purchaseListeners.size + native.errorListeners.size).toBe(0);
  if (result.kind !== "purchased") throw new Error("Expected a purchase");
  expect(native.calls.some(([name]) => name === "finishTransaction")).toBe(
    false,
  );
  await result.finish();
  expect(native.calls.at(-1)).toEqual([
    "finishTransaction",
    {
      purchase: {
        productId: "space.monthly",
        purchaseState: "purchased",
        purchaseToken: "signed.jws.token",
      },
      isConsumable: false,
    },
  ]);
});

test("on Android the purchase carries the account id and the offer's token, and the purchase token is the proof", async () => {
  native.products = [
    {
      id: "space.monthly",
      subscriptionOffers: [{ offerTokenAndroid: "offer-1" }],
    },
  ];
  native.onRequest = () => {
    fire({
      productId: "space.monthly",
      purchaseState: "purchased",
      purchaseToken: "play-token",
    });
    return Promise.resolve();
  };
  const result = await createExpoIapStore("android").purchase(REQUEST);
  expect(result).toMatchObject({
    kind: "purchased",
    proof: { store: "google_play", purchaseToken: "play-token" },
  });
  expect(native.calls[1]).toEqual([
    "requestPurchase",
    {
      type: "subs",
      request: {
        google: {
          skus: ["space.monthly"],
          obfuscatedAccountId: "user-1",
          subscriptionOffers: [{ sku: "space.monthly", offerToken: "offer-1" }],
        },
      },
    },
  ]);
});

test("a product the store does not list, or an Android product with no offer, is unavailable and starts no purchase", async () => {
  expect(await createExpoIapStore("android").purchase(REQUEST)).toEqual({
    kind: "unavailable",
  });
  native.products = [{ id: "space.monthly", subscriptionOffers: [] }];
  expect(await createExpoIapStore("android").purchase(REQUEST)).toEqual({
    kind: "unavailable",
  });
  native.products = [];
  expect(await createExpoIapStore("ios").purchase(REQUEST)).toEqual({
    kind: "unavailable",
  });
  expect(native.calls.some(([name]) => name === "requestPurchase")).toBe(false);
});

test.each([
  ["user-cancelled", "cancelled"],
  ["pending", "pending"],
  ["deferred-payment", "pending"],
  ["already-owned", "already_owned"],
  ["duplicate-purchase", "already_owned"],
  ["billing-unavailable", "unavailable"],
  ["sku-not-found", "unavailable"],
  ["network-error", "failed"],
  ["unknown", "failed"],
] as const)("the store's %s error reads as %s", async (code, kind) => {
  native.products = [{ id: "space.monthly" }];
  const store = createExpoIapStore("ios");
  native.onRequest = () => {
    fail(code);
    return Promise.resolve();
  };
  expect(await store.purchase(REQUEST)).toEqual({ kind });
  // The same code when the call itself rejects.
  native.onRequest = () => Promise.reject({ code });
  expect(await store.purchase(REQUEST)).toEqual({ kind });
});

test("a purchase still pending, or one with no proof, is not delivered", async () => {
  native.products = [{ id: "space.monthly" }];
  const store = createExpoIapStore("ios");
  native.onRequest = () => {
    fire({
      productId: "space.monthly",
      purchaseState: "pending",
      purchaseToken: "t",
    });
    return Promise.resolve();
  };
  expect(await store.purchase(REQUEST)).toEqual({ kind: "pending" });
  native.onRequest = () => {
    fire({
      productId: "space.monthly",
      purchaseState: "purchased",
      purchaseToken: "",
    });
    return Promise.resolve();
  };
  expect(await store.purchase(REQUEST)).toEqual({ kind: "failed" });
  native.onRequest = () => Promise.reject(new Error("no code"));
  expect(await store.purchase(REQUEST)).toEqual({ kind: "failed" });
});

test("the purchases the store holds are those of this build's products that completed and carry a proof", async () => {
  native.available = [
    {
      productId: "space.monthly",
      purchaseState: "purchased",
      purchaseToken: "one",
    },
    {
      productId: "space.monthly",
      purchaseState: "pending",
      purchaseToken: "two",
    },
    { productId: "other", purchaseState: "purchased", purchaseToken: "three" },
    {
      productId: "space.yearly",
      purchaseState: "purchased",
      purchaseToken: null,
    },
    {
      productId: "space.yearly",
      purchaseState: "purchased",
      purchaseToken: "five",
    },
  ];
  const held = await createExpoIapStore("android").held(
    new Set(["space.monthly", "space.yearly"]),
  );
  expect(held.map((one) => one.proof)).toEqual([
    { store: "google_play", purchaseToken: "one" },
    { store: "google_play", purchaseToken: "five" },
  ]);
  await held[1]!.finish();
  expect(native.calls.at(-1)).toEqual([
    "finishTransaction",
    { purchase: native.available[4], isConsumable: false },
  ]);
});
