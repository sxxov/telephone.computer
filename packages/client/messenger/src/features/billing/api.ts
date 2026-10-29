import type { ApiClient } from "../../api/client";
import type { PlanBypassApi } from "./bypass";
import type { BillingApi } from "./credit";
import {
  claimPlanBypass,
  readSubscriptions,
  restorePurchases,
  submitPurchase,
} from "./requests";

/** The billing flows' view of the server (`/v2/billing`): what the account's signed-in client sends and reads. */
export function billingApi(client: ApiClient): BillingApi & PlanBypassApi {
  return {
    restore: (purchases, signal) => restorePurchases(client, purchases, signal),
    submit: (proof, signal) => submitPurchase(client, proof, signal),
    subscriptions: (signal) => readSubscriptions(client, signal),
    planBypass: (phone, signal) => claimPlanBypass(client, phone, signal),
  };
}
