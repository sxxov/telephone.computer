import type { StorePurchase } from "@common/contracts/http/billing";
import * as Sentry from "@sentry/react-native";
import {
  deepLinkToSubscriptions,
  ErrorCode,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  initConnection,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  showManageSubscriptionsIOS,
} from "expo-iap";
import type { StoreProduct } from "./config";
import type { ManagePort } from "./manage";
import { priceKey, type StorePort, type StorePurchaseResult } from "./store";

type Platform = "ios" | "android";

/** The store's proof of a purchase: the App Store's signed transaction, or Play's purchase token. */
function proofOf(
  platform: Platform,
  token: string | null | undefined,
): StorePurchase | null {
  if (token === null || token === undefined || token === "") return null;
  return platform === "ios"
    ? { store: "app_store", signedTransaction: token }
    : { store: "google_play", purchaseToken: token };
}

const FAILURES = new Map<string, StorePurchaseResult>([
  [ErrorCode.UserCancelled, { kind: "cancelled" }],
  [ErrorCode.Pending, { kind: "pending" }],
  [ErrorCode.DeferredPayment, { kind: "pending" }],
  [ErrorCode.AlreadyOwned, { kind: "already_owned" }],
  [ErrorCode.DuplicatePurchase, { kind: "already_owned" }],
  [ErrorCode.BillingUnavailable, { kind: "unavailable" }],
  [ErrorCode.IapNotAvailable, { kind: "unavailable" }],
  [ErrorCode.ItemUnavailable, { kind: "unavailable" }],
  [ErrorCode.SkuNotFound, { kind: "unavailable" }],
  [ErrorCode.EmptySkuList, { kind: "unavailable" }],
  [ErrorCode.FeatureNotSupported, { kind: "unavailable" }],
]);

/** How the store's error for a purchase reads: a choice, a wait, a missing product, or a failure. */
function failureOf(code: string | undefined): StorePurchaseResult {
  return FAILURES.get(code ?? "") ?? { kind: "failed" };
}

/** The error code of whatever a rejected store call threw, when it carries one. */
function codeOf(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String(error.code)
    : undefined;
}

let connection: Promise<boolean> | undefined;
/** Opens the store connection once; false when the store cannot be reached (no Play Store, a simulator without StoreKit). */
function connect(): Promise<boolean> {
  connection ??= initConnection().catch((error: unknown) => {
    Sentry.captureException(error);
    return false;
  });
  return connection;
}

/** The store's offer for the product: Play's offer for its base plan, with its token to buy it by, or the App Store product itself. */
type Offer = { token: string; price: string };

/**
 * What the store lists for each product (one fetch for all of them). A Play subscription holds a base plan for each
 * plan, so the offer is the one for the product's base plan (the first, when it has several). A product the store
 * does not list, or a base plan with no offer, is left out.
 */
async function offersOf(
  products: readonly r<StoreProduct>[],
): Promise<ReadonlyMap<string, Offer>> {
  const skus = [...new Set(products.map((one) => one.productId))];
  const listed =
    skus.length === 0 ? [] : await fetchProducts({ skus, type: "subs" });
  const offers = new Map<string, Offer>();
  for (const wanted of products) {
    const product = listed?.find((one) => one.id === wanted.productId);
    if (product === undefined) continue;
    if (wanted.basePlan === null) {
      offers.set(priceKey(wanted), { token: "", price: product.displayPrice });
      continue;
    }
    const offer =
      "subscriptionOffers" in product
        ? product.subscriptionOffers?.find(
            (one) =>
              one.basePlanIdAndroid === wanted.basePlan &&
              typeof one.offerTokenAndroid === "string" &&
              one.offerTokenAndroid !== "",
          )
        : undefined;
    if (offer?.offerTokenAndroid != null)
      offers.set(priceKey(wanted), {
        token: offer.offerTokenAndroid,
        price: offer.displayPrice,
      });
  }
  return offers;
}

/** Runs the store's purchase and resolves with the first purchase event or error that answers it. */
function runPurchase(
  platform: Platform,
  productId: string,
  accountId: string,
  offerToken: string,
): Promise<StorePurchaseResult> {
  return new Promise<StorePurchaseResult>((resolve) => {
    const listeners = [
      purchaseUpdatedListener((purchase) => {
        if (purchase.productId !== productId) return;
        const proof = proofOf(platform, purchase.purchaseToken);
        finish(
          purchase.purchaseState === "pending"
            ? { kind: "pending" }
            : proof === null
              ? { kind: "failed" }
              : {
                  kind: "purchased",
                  proof,
                  finish: () =>
                    finishTransaction({ purchase, isConsumable: false }),
                },
        );
      }),
      purchaseErrorListener((error) => finish(failureOf(error.code))),
    ];
    function finish(result: r<StorePurchaseResult>) {
      for (const listener of listeners) listener.remove();
      resolve(result);
    }
    requestPurchase({
      type: "subs",
      request:
        platform === "ios"
          ? { apple: { sku: productId, appAccountToken: accountId } }
          : {
              google: {
                skus: [productId],
                obfuscatedAccountId: accountId,
                subscriptionOffers: [{ sku: productId, offerToken }],
              },
            },
    }).catch((error: unknown) => finish(failureOf(codeOf(error))));
  });
}

/**
 * The native store through `expo-iap` (C129): StoreKit 2 on iOS and Play Billing on Android. The purchase is
 * tagged with the account id (`appAccountToken` on iOS, `obfuscatedAccountId` on Android), which the server
 * checks against the signed-in account, so a purchase cannot fund another person's Space. The transaction is
 * finished only when the caller says the server accepted it.
 */
export function createExpoIapStore(platform: Platform): StorePort {
  return {
    async held(productIds) {
      if (!(await connect())) return [];
      const purchases = await getAvailablePurchases();
      return purchases.flatMap((purchase) => {
        const proof = proofOf(platform, purchase.purchaseToken);
        return proof === null ||
          purchase.purchaseState !== "purchased" ||
          !productIds.has(purchase.productId)
          ? []
          : [
              {
                proof,
                finish: () =>
                  finishTransaction({ purchase, isConsumable: false }),
              },
            ];
      });
    },
    async purchase({ productId, basePlan, accountId }) {
      if (!(await connect())) return { kind: "unavailable" };
      const offer = (await offersOf([{ productId, basePlan }])).get(
        priceKey({ productId, basePlan }),
      );
      // No product, or no Play offer for its base plan to buy it with.
      if (offer === undefined) return { kind: "unavailable" };
      return runPurchase(platform, productId, accountId, offer.token);
    },
    async prices(products) {
      if (!(await connect())) return new Map();
      const offers = await offersOf(products);
      return new Map([...offers].map(([key, offer]) => [key, offer.price]));
    },
  };
}

/**
 * The store's own subscription management through `expo-iap`. `deepLinkToSubscriptions` opens the same web address
 * on iOS, so iOS uses `showManageSubscriptionsIOS`, which presents StoreKit's Manage Subscriptions sheet over the
 * app; Android's `deepLinkToSubscriptions` opens the named subscription's page in Play. The sheet's changes reach
 * the server by the store's notices, so what it resolves with is not read.
 */
export function createExpoIapManage(): ManagePort {
  return {
    showSheet: async () => {
      await connect();
      await showManageSubscriptionsIOS();
    },
    openPlay: async (target) => {
      await connect();
      await deepLinkToSubscriptions(target);
    },
  };
}
