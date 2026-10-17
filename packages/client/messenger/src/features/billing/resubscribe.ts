import type {
  PurchaseRefusal,
  StorePurchase,
} from "@common/contracts/http/billing";
import type { GroupItem } from "../groups/requests";
import type { StoreChoice, StoreProduct } from "./config";
import type { PurchaseOutcome, Subscription } from "./requests";
import { lowestFreeSlot } from "./slots";
import type { HeldPurchase, StorePort } from "./store";

/** What the server does with a purchase sent for a Space; the app passes the real call, tests a fake. */
type ResubscribeApi = {
  fund: (
    purchase: r<StorePurchase>,
    groupId: string,
    signal?: AbortSignal,
  ) => Promise<PurchaseOutcome>;
};

/** How resubscribing a paused Space ended. */
export type ResubscribeOutcome =
  // The Space is funded again: the server restores it, so it reads active once the app asks again.
  | { kind: "resubscribed" }
  | { kind: "cancelled" }
  // The store needs more before the purchase completes; nothing is entitled yet.
  | { kind: "pending" }
  | { kind: "refused"; reason: PurchaseRefusal }
  // The account's subscription already runs another Space, so it cannot be bought again here.
  | { kind: "already_subscribed" }
  // The Space cannot be funded (it expired, is already paid, or is not the account's). The purchase is kept.
  | { kind: "not_billable" }
  | { kind: "unavailable" }
  | { kind: "failed" };

/** Whether the Space can be paid again from here: it is paused (within its 30 days) and the person owns it. */
export function canResubscribe(group: r<Pick<GroupItem, "status" | "role">>) {
  return group.status === "paused" && group.role === "owner";
}

/**
 * The product to buy for the Space: the plan it was last paid with (Personal when no subscription names it), in the
 * lowest slot no active subscription of this store account holds (C134). That is usually the slot it lapsed in; a
 * Space bought again after another took that slot gets the next free one. Null when every slot is held, or the
 * build has no product for it.
 */
export function productForSpace(
  subscriptions: readonly r<
    Pick<
      Subscription,
      "groupId" | "plan" | "store" | "slot" | "state" | "accessUntil"
    >
  >[],
  groupId: string,
  choice: r<Pick<StoreChoice, "storeName" | "slots" | "productFor">>,
  now: number,
): StoreProduct | null {
  const plan =
    subscriptions.find((one) => one.groupId === groupId)?.plan ?? "personal";
  const slot = lowestFreeSlot(
    subscriptions,
    choice.storeName,
    choice.slots,
    now,
  );
  return slot === null ? null : choice.productFor(slot, plan);
}

type Deps = {
  store: StorePort;
  api: ResubscribeApi;
  productIds: ReadonlySet<string>;
};

type ResubscribeRequest = r<
  StoreProduct & { accountId: string; groupId: string }
>;

/** What sending the held purchases found when none of them funded the Space. */
type Found = {
  pending: boolean;
  unavailable: boolean;
  refusal: PurchaseRefusal | null;
};

/**
 * Sends each purchase the store still holds for the Space, so a subscription already bought (a delivery that
 * failed, or bought on another phone) funds it instead of being bought twice. The store is told a purchase was
 * delivered once the server recorded it, whether or not it funded this Space (it may run another). Answers true
 * once one funds the Space.
 */
async function fundFromHeld(
  deps: r<Deps>,
  groupId: string,
  found: wr<Found>,
  signal?: AbortSignal,
): Promise<boolean> {
  const held: readonly HeldPurchase[] = await deps.store.held(deps.productIds);
  for (const purchase of held) {
    const outcome = await deps.api.fund(purchase.proof, groupId, signal);
    switch (outcome.kind) {
      case "verified":
        await purchase.finish();
        return true;
      case "group_not_billable":
        await purchase.finish();
        break;
      case "pending":
        found.pending = true;
        break;
      case "unavailable":
        found.unavailable = true;
        break;
      case "refused":
        found.refusal ??= outcome.reason;
        break;
    }
  }
  return false;
}

/**
 * Resubscribe (P3-22, C129): pays a paused Space again through the store. What the store already holds is sent
 * first, naming the Space, so a purchase made earlier is not bought twice; otherwise the store's purchase for
 * `productId` runs, tagged with the account id, and its transaction is sent with the Space's id so the server
 * funds that Space, whether the store gave a renewal of the same subscription (Apple) or a new one (Google Play).
 * The store is told only after the server accepted the purchase.
 */
export async function resubscribeSpace(
  deps: r<Deps>,
  request: ResubscribeRequest,
  signal?: AbortSignal,
): Promise<ResubscribeOutcome> {
  const found: Found = { pending: false, unavailable: false, refusal: null };
  if (await fundFromHeld(deps, request.groupId, found, signal))
    return { kind: "resubscribed" };
  // A purchase the store holds that cannot fund the Space is not bought again over.
  if (found.unavailable) return { kind: "unavailable" };
  if (found.pending) return { kind: "pending" };
  if (found.refusal !== null) return { kind: "refused", reason: found.refusal };
  const bought = await deps.store.purchase(request);
  switch (bought.kind) {
    case "cancelled":
    case "pending":
    case "unavailable":
    case "failed":
      return { kind: bought.kind };
    // The account holds this subscription already, and it funds no paused Space: it runs another.
    case "already_owned":
      return { kind: "already_subscribed" };
    case "purchased":
      return deliver(deps, bought, request.groupId, signal);
  }
}

async function deliver(
  deps: r<Deps>,
  bought: r<HeldPurchase>,
  groupId: string,
  signal?: AbortSignal,
): Promise<ResubscribeOutcome> {
  const outcome = await deps.api.fund(bought.proof, groupId, signal);
  switch (outcome.kind) {
    case "verified":
      await bought.finish();
      return { kind: "resubscribed" };
    case "group_not_billable":
      await bought.finish();
      return { kind: "not_billable" };
    case "pending":
    case "unavailable":
      return { kind: outcome.kind };
    case "refused":
      return { kind: "refused", reason: outcome.reason };
  }
}
