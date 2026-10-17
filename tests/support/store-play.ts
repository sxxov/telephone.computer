// Synthetic Google Play purchases for tests (P3-19): the JSON `purchases.subscriptionsv2.get` answers.
export const PLAY_PACKAGE = "computer.telephone.messenger";

type PlayOptions = {
  state?: string;
  productId?: string;
  /** The base plan bought, one of the product's; "personal" unless given. */
  basePlan?: string | null;
  expiryTime?: number;
  account?: string | null;
  linked?: string;
  test?: boolean;
};

/** A `SubscriptionPurchaseV2` for the account (the id the app gave Play as `obfuscatedExternalAccountId`). */
export function playSubscription(
  account: string,
  options: r<PlayOptions> = {},
): Record<string, unknown> {
  const holder = options.account === undefined ? account : options.account;
  return {
    kind: "androidpublisher#subscriptionPurchaseV2",
    subscriptionState: options.state ?? "SUBSCRIPTION_STATE_ACTIVE",
    lineItems: [
      {
        productId: options.productId ?? "space1",
        expiryTime: new Date(
          options.expiryTime ?? 30 * 24 * 60 * 60 * 1000,
        ).toISOString(),
        ...(options.basePlan === null
          ? {}
          : { offerDetails: { basePlanId: options.basePlan ?? "personal" } }),
      },
    ],
    ...(options.linked === undefined
      ? {}
      : { linkedPurchaseToken: options.linked }),
    ...(holder === null
      ? {}
      : {
          externalAccountIdentifiers: { obfuscatedExternalAccountId: holder },
        }),
    ...(options.test === true ? { testPurchase: {} } : {}),
  };
}

/** A Real-time Developer Notification body for a token. */
export function playNotification(
  token: string,
  options: r<{
    type?: number;
    voided?: { productType: number };
    packageName?: string;
    test?: boolean;
    oneTime?: boolean;
  }> = {},
): Record<string, unknown> {
  return {
    version: "1.0",
    packageName: options.packageName ?? PLAY_PACKAGE,
    eventTimeMillis: "1000",
    ...(options.test === true ? { testNotification: { version: "1.0" } } : {}),
    ...(options.oneTime === true
      ? { oneTimeProductNotification: { notificationType: 1 } }
      : {}),
    ...(options.voided === undefined
      ? options.test === true || options.oneTime === true
        ? {}
        : {
            subscriptionNotification: {
              version: "1.0",
              notificationType: options.type ?? 2,
              purchaseToken: token,
              subscriptionId: "space1",
            },
          }
      : {
          voidedPurchaseNotification: {
            purchaseToken: token,
            orderId: "order-1",
            productType: options.voided.productType,
            refundType: 1,
          },
        }),
  };
}
