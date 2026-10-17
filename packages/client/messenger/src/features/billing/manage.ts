import { storeProductIds } from "@common/contracts/plans";
import type { Subscription } from "./requests";

/** Where each store lists the person's subscriptions: the page that opens when its own sheet or page cannot. */
const FALLBACK_URLS = {
  ios: "https://apps.apple.com/account/subscriptions",
  android: "https://play.google.com/store/account/subscriptions",
} as const;

function manageFallbackUrl(platform: "ios" | "android"): string {
  return FALLBACK_URLS[platform];
}

/**
 * The store's own place to manage a subscription, as the app uses it (C134): StoreKit's Manage Subscriptions
 * sheet on iOS, which opens over the app, and the subscription's page in Google Play on Android. The real one is
 * `createExpoIapManage`; tests pass a fake.
 */
export interface ManagePort {
  /** iOS: presents StoreKit's Manage Subscriptions sheet; it resolves when the person closes it. */
  showSheet(): Promise<void>;
  /** Android: opens this subscription's page in Play (`skuAndroid` is the slot's subscription id). */
  openPlay(
    target: r<{ skuAndroid: string; packageNameAndroid: string }>,
  ): Promise<void>;
}

/** Which subscription Android opens: the slot's subscription id and this app's package; null where the app does not know it. */
export type ManageTarget = {
  sku: string | null;
  packageName: string | null;
};

/**
 * The Play subscription id of the Space's slot (`space1`), which is what Play's page is opened by: the id the app
 * buys the slot with (C134). Null for a subscription of the other store, or none: Play has no page for it.
 */
export function playSku(
  subscription: r<Pick<Subscription, "plan" | "slot" | "store">> | null,
): string | null {
  return subscription?.store === "google_play"
    ? storeProductIds(subscription.slot, subscription.plan).googlePlay.product
    : null;
}

type Deps = {
  platform: "ios" | "android";
  port: ManagePort;
  linking: { openURL: (url: string) => Promise<unknown> };
  /** Where a failure is reported. */
  report: (error: unknown) => void;
};

/**
 * Opens the store's own place to manage the Space's subscription, where the plan is changed: the sheet on iOS, the
 * subscription's page on Android. When that fails, or Android has no subscription to name, the store's list of
 * subscriptions opens by its address instead; a failure there is reported, and there is nothing more to do.
 */
export async function manageSubscription(
  deps: r<Deps>,
  target: r<ManageTarget>,
): Promise<void> {
  try {
    if (deps.platform === "ios") {
      await deps.port.showSheet();
      return;
    }
    if (target.sku !== null && target.packageName !== null) {
      await deps.port.openPlay({
        skuAndroid: target.sku,
        packageNameAndroid: target.packageName,
      });
      return;
    }
  } catch (error) {
    deps.report(error);
  }
  try {
    await deps.linking.openURL(manageFallbackUrl(deps.platform));
  } catch (error) {
    deps.report(error);
  }
}
