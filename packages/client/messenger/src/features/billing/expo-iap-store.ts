import type { StorePurchase } from "@common/contracts/http/billing";
import * as Sentry from "@sentry/react-native";
import {
  ErrorCode,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  initConnection,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
} from "expo-iap";
import type { StorePort, StorePurchaseResult } from "./store";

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

/** The first offer's token of a Play subscription: each product is one subscription with one base plan. */
async function offerTokenOf(productId: string): Promise<string | null> {
  const products = await fetchProducts({ skus: [productId], type: "subs" });
  const product = products?.[0];
  if (product === undefined) return null;
  const token =
    "subscriptionOffers" in product
      ? product.subscriptionOffers?.[0]?.offerTokenAndroid
      : undefined;
  return token ?? "";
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
    async purchase({ productId, accountId }) {
      if (!(await connect())) return { kind: "unavailable" };
      const offerToken = await offerTokenOf(productId);
      // No product, or no Play offer to buy it with.
      if (offerToken === null || (platform === "android" && offerToken === ""))
        return { kind: "unavailable" };
      return runPurchase(platform, productId, accountId, offerToken);
    },
  };
}
