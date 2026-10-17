import type { ApiClient } from "../../api/client";
import type { BillingApi } from "./credit";
import {
  readSubscriptions,
  restorePurchases,
  submitPurchase,
} from "./requests";

/** The billing flows' view of the server (`/v2/billing`): what the account's signed-in client sends and reads. */
export function billingApi(client: ApiClient): BillingApi {
  return {
    restore: (purchases, signal) => restorePurchases(client, purchases, signal),
    submit: (proof, signal) => submitPurchase(client, proof, signal),
    subscriptions: (signal) => readSubscriptions(client, signal),
  };
}
