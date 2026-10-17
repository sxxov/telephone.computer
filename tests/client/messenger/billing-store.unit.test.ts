import { beforeEach, expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ManagePort } from "../../../packages/client/messenger/src/features/billing/manage";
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
  /** What requestPurchase does: fires an event, or rejects, or resolves with what the store returned. */
  onRequest: (() => Promise.resolve()) as () => Promise<unknown>,
  /** What the store's own subscription management does: opens, or rejects. */
  onManage: (() => Promise.resolve()) as () => Promise<void>,
};
function reset() {
  native.connected = true;
  native.calls = [];
  native.products = [];
  native.available = [];
  native.purchaseListeners.clear();
  native.errorListeners.clear();
  native.onRequest = () => Promise.resolve();
  native.onManage = () => Promise.resolve();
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
  showManageSubscriptionsIOS: () => {
    native.calls.push(["showManageSubscriptionsIOS", null]);
    return native.onManage();
  },
  deepLinkToSubscriptions: (options: unknown) => {
    native.calls.push(["deepLinkToSubscriptions", options]);
    return native.onManage();
  },
}));
await mock.module(resolve("@sentry/react-native"), () => ({
  captureException: () => undefined,
}));
const { createExpoIapManage, createExpoIapStore } = (await import(source)) as {
  createExpoIapManage: () => ManagePort;
  createExpoIapStore: (platform: "ios" | "android") => StorePort;
};

// An App Store product is a plan in a slot's group; a Play subscription is a slot with a base plan per plan (C134).
const IOS = {
  productId: "space1.personal",
  basePlan: null,
  accountId: "user-1",
} as const;
const ANDROID = {
  productId: "space1",
  basePlan: "team",
  accountId: "user-1",
} as const;
const fire = (event: r<PurchaseEvent>) => {
  for (const listener of [...native.purchaseListeners]) listener(event);
};
const fail = (code: string) => {
  for (const listener of [...native.errorListeners]) listener({ code });
};
beforeEach(reset);

test("on iOS the purchase is tagged with the account id, and the signed transaction is the proof, finished on request", async () => {
  native.products = [{ id: "space1.personal", displayPrice: "$20.00" }];
  native.onRequest = () => {
    const purchase = {
      productId: "space1.personal",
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
  const result = await store.purchase(IOS);
  expect(result).toMatchObject({
    kind: "purchased",
    proof: { store: "app_store", signedTransaction: "signed.jws.token" },
  });
  expect(native.calls[1]).toEqual([
    "requestPurchase",
    {
      type: "subs",
      request: {
        apple: { sku: "space1.personal", appAccountToken: "user-1" },
      },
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
        productId: "space1.personal",
        purchaseState: "purchased",
        purchaseToken: "signed.jws.token",
      },
      isConsumable: false,
    },
  ]);
});

test("on Android the purchase carries the account id and the token of the offer for the plan's base plan, and the purchase token is the proof", async () => {
  native.products = [
    {
      id: "space1",
      subscriptionOffers: [
        { basePlanIdAndroid: "personal", offerTokenAndroid: "offer-personal" },
        { basePlanIdAndroid: "team", offerTokenAndroid: "offer-team" },
        { basePlanIdAndroid: "company", offerTokenAndroid: "offer-company" },
      ],
    },
  ];
  native.onRequest = () => {
    fire({
      productId: "space1",
      purchaseState: "purchased",
      purchaseToken: "play-token",
    });
    return Promise.resolve();
  };
  const result = await createExpoIapStore("android").purchase(ANDROID);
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
          skus: ["space1"],
          obfuscatedAccountId: "user-1",
          subscriptionOffers: [{ sku: "space1", offerToken: "offer-team" }],
        },
      },
    },
  ]);
});

test("a product the store does not list, or an Android product with no offer for the base plan, is unavailable and starts no purchase", async () => {
  expect(await createExpoIapStore("android").purchase(ANDROID)).toEqual({
    kind: "unavailable",
  });
  native.products = [{ id: "space1", subscriptionOffers: [] }];
  expect(await createExpoIapStore("android").purchase(ANDROID)).toEqual({
    kind: "unavailable",
  });
  // The subscription has offers, but none for this plan's base plan.
  native.products = [
    {
      id: "space1",
      subscriptionOffers: [
        { basePlanIdAndroid: "personal", offerTokenAndroid: "offer-personal" },
      ],
    },
  ];
  expect(await createExpoIapStore("android").purchase(ANDROID)).toEqual({
    kind: "unavailable",
  });
  native.products = [];
  expect(await createExpoIapStore("ios").purchase(IOS)).toEqual({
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
  native.products = [{ id: "space1.personal" }];
  const store = createExpoIapStore("ios");
  native.onRequest = () => {
    fail(code);
    return Promise.resolve();
  };
  expect(await store.purchase(IOS)).toEqual({ kind });
  // The same code when the call itself rejects.
  native.onRequest = () => Promise.reject({ code });
  expect(await store.purchase(IOS)).toEqual({ kind });
});

test("a purchase still pending, or one with no proof, is not delivered", async () => {
  native.products = [{ id: "space1.personal" }];
  const store = createExpoIapStore("ios");
  native.onRequest = () => {
    fire({
      productId: "space1.personal",
      purchaseState: "pending",
      purchaseToken: "t",
    });
    return Promise.resolve();
  };
  expect(await store.purchase(IOS)).toEqual({ kind: "pending" });
  native.onRequest = () => {
    fire({
      productId: "space1.personal",
      purchaseState: "purchased",
      purchaseToken: "",
    });
    return Promise.resolve();
  };
  expect(await store.purchase(IOS)).toEqual({ kind: "failed" });
  native.onRequest = () => Promise.reject(new Error("no code"));
  expect(await store.purchase(IOS)).toEqual({ kind: "failed" });
});

test("the purchases the store holds are those of this build's products that completed and carry a proof", async () => {
  native.available = [
    {
      productId: "space1",
      purchaseState: "purchased",
      purchaseToken: "one",
    },
    {
      productId: "space1",
      purchaseState: "pending",
      purchaseToken: "two",
    },
    { productId: "other", purchaseState: "purchased", purchaseToken: "three" },
    {
      productId: "space2",
      purchaseState: "purchased",
      purchaseToken: null,
    },
    {
      productId: "space2",
      purchaseState: "purchased",
      purchaseToken: "five",
    },
  ];
  const held = await createExpoIapStore("android").held(
    new Set(["space1", "space2"]),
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

test("the store's own prices are read for the plans it lists: the App Store product's, and Play's offer for the base plan", async () => {
  native.products = [
    { id: "space1.personal", displayPrice: "RM 89.90" },
    { id: "space1.team", displayPrice: "RM 899.00" },
  ];
  const ios = await createExpoIapStore("ios").prices([
    { productId: "space1.personal", basePlan: null },
    { productId: "space1.team", basePlan: null },
    // Not listed by the store: no price.
    { productId: "space1.company", basePlan: null },
  ]);
  expect([...ios]).toEqual([
    ["space1.personal", "RM 89.90"],
    ["space1.team", "RM 899.00"],
  ]);
  // One fetch for all the products, asked once for each subscription.
  expect(native.calls).toEqual([
    [
      "fetchProducts",
      {
        skus: ["space1.personal", "space1.team", "space1.company"],
        type: "subs",
      },
    ],
  ]);
  native.calls = [];
  native.products = [
    {
      id: "space1",
      subscriptionOffers: [
        {
          basePlanIdAndroid: "personal",
          offerTokenAndroid: "t1",
          displayPrice: "RM 89.90",
        },
        {
          basePlanIdAndroid: "team",
          offerTokenAndroid: "t2",
          displayPrice: "RM 899.00",
        },
      ],
    },
  ];
  const android = await createExpoIapStore("android").prices([
    { productId: "space1", basePlan: "personal" },
    { productId: "space1", basePlan: "team" },
    { productId: "space1", basePlan: "company" },
  ]);
  expect([...android]).toEqual([
    ["space1/personal", "RM 89.90"],
    ["space1/team", "RM 899.00"],
  ]);
  expect(native.calls).toEqual([
    ["fetchProducts", { skus: ["space1"], type: "subs" }],
  ]);
});

test("the store's own subscription management: iOS presents StoreKit's sheet and Android opens the named subscription in Play", async () => {
  const manage = createExpoIapManage();
  await manage.showSheet();
  expect(native.calls).toEqual([["showManageSubscriptionsIOS", null]]);
  native.calls = [];
  await manage.openPlay({
    skuAndroid: "space1",
    packageNameAndroid: "computer.telephone.messenger",
  });
  expect(native.calls).toEqual([
    [
      "deepLinkToSubscriptions",
      {
        skuAndroid: "space1",
        packageNameAndroid: "computer.telephone.messenger",
      },
    ],
  ]);
  // A store that will not open it rejects, which the caller turns into the store's web address.
  native.onManage = () => Promise.reject(new Error("no store"));
  await expect(manage.showSheet()).rejects.toThrow("no store");
  await expect(
    manage.openPlay({ skuAndroid: "space1", packageNameAndroid: "p" }),
  ).rejects.toThrow("no store");
});

// Changing a Space's plan inside its slot (BP-07, C134): what each store is asked, by direction.
const OFFERS = [
  { basePlanIdAndroid: "personal", offerTokenAndroid: "offer-personal" },
  { basePlanIdAndroid: "team", offerTokenAndroid: "offer-team" },
  { basePlanIdAndroid: "company", offerTokenAndroid: "offer-company" },
];
const IOS_UP = {
  from: { productId: "space2.personal", basePlan: null },
  to: { productId: "space2.team", basePlan: null },
  direction: "upgrade",
  accountId: "user-1",
} as const;
const IOS_DOWN = {
  from: { productId: "space2.company", basePlan: null },
  to: { productId: "space2.team", basePlan: null },
  direction: "downgrade",
  accountId: "user-1",
} as const;
const PLAY_UP = {
  from: { productId: "space2", basePlan: "personal" },
  to: { productId: "space2", basePlan: "company" },
  direction: "upgrade",
  accountId: "user-1",
} as const;
const PLAY_DOWN = {
  from: { productId: "space2", basePlan: "company" },
  to: { productId: "space2", basePlan: "team" },
  direction: "downgrade",
  accountId: "user-1",
} as const;
const requested = () =>
  native.calls.filter(([name]) => name === "requestPurchase");

test("on iOS a change buys the sibling product of the Space's own slot, tagged with the account id, for an upgrade and a downgrade alike", async () => {
  native.products = [{ id: "space2.team", displayPrice: "$200.00" }];
  native.onRequest = () => {
    fire({
      productId: "space2.team",
      purchaseState: "purchased",
      purchaseToken: "signed.team",
    });
    return Promise.resolve();
  };
  const upgraded = await createExpoIapStore("ios").change(IOS_UP);
  expect(upgraded).toMatchObject({
    kind: "purchased",
    proof: { store: "app_store", signedTransaction: "signed.team" },
  });
  // The request is for the product being moved to, never a new slot, and carries no replacement.
  expect(requested()).toEqual([
    [
      "requestPurchase",
      {
        type: "subs",
        request: { apple: { sku: "space2.team", appAccountToken: "user-1" } },
      },
    ],
  ]);
  // A downgrade asks the same way: the App Store holds it for the renewal and sends no transaction yet.
  native.calls = [];
  native.onRequest = () => Promise.resolve();
  expect(await createExpoIapStore("ios").change(IOS_DOWN)).toEqual({
    kind: "scheduled",
  });
  expect(requested()).toEqual([
    [
      "requestPurchase",
      {
        type: "subs",
        request: { apple: { sku: "space2.team", appAccountToken: "user-1" } },
      },
    ],
  ]);
  expect(native.purchaseListeners.size + native.errorListeners.size).toBe(0);
});

test("on Android an upgrade requests the new base plan against the current purchase token, replaced at once with time proration", async () => {
  native.products = [{ id: "space2", subscriptionOffers: OFFERS }];
  native.available = [
    {
      productId: "space2",
      purchaseState: "purchased",
      purchaseToken: "old-token",
    },
  ];
  native.onRequest = () => {
    fire({
      productId: "space2",
      purchaseState: "purchased",
      purchaseToken: "new-token",
    });
    return Promise.resolve();
  };
  const result = await createExpoIapStore("android").change(PLAY_UP);
  expect(result).toMatchObject({
    kind: "purchased",
    proof: { store: "google_play", purchaseToken: "new-token" },
  });
  expect(requested()).toEqual([
    [
      "requestPurchase",
      {
        type: "subs",
        request: {
          google: {
            skus: ["space2"],
            obfuscatedAccountId: "user-1",
            subscriptionOffers: [
              { sku: "space2", offerToken: "offer-company" },
            ],
            purchaseToken: "old-token",
            subscriptionProductReplacementParams: {
              oldProductId: "space2",
              replacementMode: "with-time-proration",
            },
          },
        },
      },
    ],
  ]);
});

test("on Android a downgrade is deferred to the renewal: the store gives no new transaction, and what it hands back for the old one is the old token", async () => {
  native.products = [{ id: "space2", subscriptionOffers: OFFERS }];
  native.available = [
    {
      productId: "space2",
      purchaseState: "purchased",
      purchaseToken: "old-token",
    },
  ];
  const store = createExpoIapStore("android");
  expect(await store.change(PLAY_DOWN)).toEqual({ kind: "scheduled" });
  expect(requested()).toEqual([
    [
      "requestPurchase",
      {
        type: "subs",
        request: {
          google: {
            skus: ["space2"],
            obfuscatedAccountId: "user-1",
            subscriptionOffers: [{ sku: "space2", offerToken: "offer-team" }],
            purchaseToken: "old-token",
            subscriptionProductReplacementParams: {
              oldProductId: "space2",
              replacementMode: "deferred",
            },
          },
        },
      },
    ],
  ]);
  // Play may answer with the purchase it already has: the caller then reads it as the old plan's.
  native.onRequest = () =>
    Promise.resolve([
      {
        productId: "space2",
        purchaseState: "purchased",
        purchaseToken: "old-token",
      },
    ]);
  expect(await store.change(PLAY_DOWN)).toMatchObject({
    kind: "purchased",
    proof: { store: "google_play", purchaseToken: "old-token" },
  });
  expect(native.purchaseListeners.size + native.errorListeners.size).toBe(0);
});

test("a change with no purchase of the slot held by this Google account, or no offer for the base plan, starts nothing", async () => {
  native.products = [{ id: "space2", subscriptionOffers: OFFERS }];
  const store = createExpoIapStore("android");
  // The account holds no purchase for the slot's subscription, or only an unfinished one.
  expect(await store.change(PLAY_UP)).toEqual({ kind: "not_held" });
  native.available = [
    { productId: "space2", purchaseState: "pending", purchaseToken: "p" },
    { productId: "space1", purchaseState: "purchased", purchaseToken: "q" },
  ];
  expect(await store.change(PLAY_UP)).toEqual({ kind: "not_held" });
  // The subscription lists no offer for the base plan moved to.
  native.available = [
    { productId: "space2", purchaseState: "purchased", purchaseToken: "t" },
  ];
  native.products = [{ id: "space2", subscriptionOffers: OFFERS.slice(0, 1) }];
  expect(await store.change(PLAY_UP)).toEqual({ kind: "unavailable" });
  native.products = [];
  expect(await createExpoIapStore("ios").change(IOS_UP)).toEqual({
    kind: "unavailable",
  });
  expect(requested()).toEqual([]);
});

test("a change the person cancels or the store refuses reads as the purchase's own errors do", async () => {
  native.products = [{ id: "space2.team" }];
  const store = createExpoIapStore("ios");
  native.onRequest = () => {
    fail("user-cancelled");
    return Promise.resolve();
  };
  expect(await store.change(IOS_UP)).toEqual({ kind: "cancelled" });
  native.onRequest = () => Promise.reject({ code: "network-error" });
  expect(await store.change(IOS_UP)).toEqual({ kind: "failed" });
  native.onRequest = () => Promise.reject({ code: "pending" });
  expect(await store.change(IOS_DOWN)).toEqual({ kind: "pending" });
});
