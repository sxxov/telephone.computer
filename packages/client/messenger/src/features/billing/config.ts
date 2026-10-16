import type { Period, PlanKey } from "../groups/plans";

/** The store product for one plan and billing period. */
type ProductKey = `${PlanKey}.${Period}`;
const PRODUCT_KEYS: readonly ProductKey[] = [
  "space.monthly",
  "space.yearly",
  "plus.monthly",
  "plus.yearly",
];

/**
 * How a build pays for a Space (C129). `store` buys through the App Store or Google Play and sends the
 * transaction to the server; `pilot` keeps the operator-granted test entitlement, for the end-to-end stack
 * and local runs while the owner has no store products yet. A store build with no product ids buys nothing:
 * the owner creates the products (owner inputs) and lists them in the build settings.
 */
export type BillingConfig =
  | { mode: "pilot" }
  | { mode: "store"; products: ReadonlyMap<ProductKey, string> };

/**
 * The product ids from `plan.period=productId` pairs, comma-separated (one set per store:
 * EXPO_PUBLIC_STORE_PRODUCTS_IOS and EXPO_PUBLIC_STORE_PRODUCTS_ANDROID). Pairs that name no plan and period, or no id, are left out.
 */
function parseProducts(
  text: string | undefined,
): ReadonlyMap<ProductKey, string> {
  const products = new Map<ProductKey, string>();
  for (const pair of (text ?? "").split(",")) {
    const [key, id, ...rest] = pair.split("=").map((part) => part.trim());
    const known = PRODUCT_KEYS.find((one) => one === key);
    if (
      known !== undefined &&
      id !== undefined &&
      /^[A-Za-z0-9._-]{1,128}$/.test(id) &&
      rest.length === 0
    )
      products.set(known, id);
  }
  return products;
}

/** The mode from the build's settings: `EXPO_PUBLIC_PILOT_GRANTS=1` turns the pilot grant on, anything else is the store. */
function billingConfig(
  settings: r<{ pilot: string | undefined; products: string | undefined }>,
): BillingConfig {
  return settings.pilot === "1"
    ? { mode: "pilot" }
    : { mode: "store", products: parseProducts(settings.products) };
}

/** This build's mode. The settings are read by name so the bundler can embed them. */
export function liveBillingConfig(platform: "ios" | "android"): BillingConfig {
  return billingConfig({
    pilot: process.env.EXPO_PUBLIC_PILOT_GRANTS,
    products:
      platform === "ios"
        ? process.env.EXPO_PUBLIC_STORE_PRODUCTS_IOS
        : process.env.EXPO_PUBLIC_STORE_PRODUCTS_ANDROID,
  });
}

/** The product to buy for a plan and period, or null when the build has none for it. */
export function productFor(
  config: r<Extract<BillingConfig, { mode: "store" }>>,
  plan: PlanKey,
  period: Period,
): string | null {
  return config.products.get(`${plan}.${period}`) ?? null;
}
