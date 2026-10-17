import { expect, test } from "bun:test";
import type { StorePurchase } from "@common/contracts/http/billing";
import type {
  PurchaseOutcome,
  Subscription,
} from "../../../packages/client/messenger/src/features/billing/requests";
import { storeChoice } from "../../../packages/client/messenger/src/features/billing/config";
import {
  canResubscribe,
  productForSpace,
  resubscribeSpace,
} from "../../../packages/client/messenger/src/features/billing/resubscribe";
import type {
  HeldPurchase,
  StorePort,
  StorePurchaseResult,
} from "../../../packages/client/messenger/src/features/billing/store";
import {
  deletionSubscriptionNote,
  resubscribeText,
} from "../../../packages/client/messenger/src/features/billing/text";

// Resubscribing a paused Space through the store (P3-22, C129): every purchase goes to the server naming the
// Space, and the store is told only after the server accepted it. The store and the server are fakes that
// record what they were asked, in order.
type ResubscribeApi = Parameters<typeof resubscribeSpace>[0]["api"];
const REQUEST = {
  productId: "space1",
  basePlan: "personal",
  accountId: "user-1",
  groupId: "space-1",
};
// An Android build with two slots (C134).
const CHOICE = storeChoice({ mode: "store", slots: 2 }, "android");
const NOW = 5_000;
const proof = (token: string): StorePurchase => ({
  store: "google_play",
  purchaseToken: token,
});
const subscription = (groupId: string | null): Subscription => ({
  subscriptionId: "sub-1",
  store: "google_play",
  productId: "space1",
  plan: "personal",
  slot: 1,
  state: "active",
  accessUntil: 1000,
  pendingPlan: null,
  groupId,
  spaceAvailable: groupId === null,
});
const funded: PurchaseOutcome = {
  kind: "verified",
  subscription: subscription("space-1"),
};

/** A fake store and server; `answers` is what the server says to each token, by default that it funds the Space. */
function fixture(
  options: {
    held?: string[];
    buy?: StorePurchaseResult | "purchased";
    answers?: Record<string, PurchaseOutcome | Error>;
  } = {},
) {
  const log: string[] = [];
  const held: HeldPurchase[] = (options.held ?? []).map((token) => ({
    proof: proof(token),
    finish: () => {
      log.push(`finish ${token}`);
      return Promise.resolve();
    },
  }));
  const store: StorePort = {
    prices: () => Promise.resolve(new Map()),
    held: () => Promise.resolve(held),
    change: () => Promise.reject(new Error("No plan change in this test")),
    purchase: (request) => {
      log.push(
        `purchase ${request.productId}/${request.basePlan} for ${request.accountId}`,
      );
      const bought = options.buy ?? { kind: "cancelled" };
      return Promise.resolve(
        bought === "purchased"
          ? {
              kind: "purchased",
              proof: proof("bought"),
              finish: () => {
                log.push("finish bought");
                return Promise.resolve();
              },
            }
          : bought,
      );
    },
  };
  const api: ResubscribeApi = {
    fund: (purchase, groupId) => {
      const token =
        purchase.store === "google_play" ? purchase.purchaseToken : "";
      log.push(`fund ${token} for ${groupId}`);
      const answer = options.answers?.[token] ?? funded;
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer);
    },
  };
  return { log, deps: { store, api, productIds: CHOICE.productIds } };
}

test("a purchase is sent for the Space, and the store is told only after the server accepted it", async () => {
  const { log, deps } = fixture({ buy: "purchased" });
  expect(await resubscribeSpace(deps, REQUEST)).toEqual({
    kind: "resubscribed",
  });
  expect(log).toEqual([
    "purchase space1/personal for user-1",
    "fund bought for space-1",
    "finish bought",
  ]);
});

test("a purchase the store already holds funds the Space and is not bought again", async () => {
  const { log, deps } = fixture({ held: ["earlier"], buy: "purchased" });
  expect(await resubscribeSpace(deps, REQUEST)).toEqual({
    kind: "resubscribed",
  });
  expect(log).toEqual(["fund earlier for space-1", "finish earlier"]);
});

test("a held purchase that runs another Space is delivered and the Space's own purchase then runs", async () => {
  const { log, deps } = fixture({
    held: ["other"],
    buy: "purchased",
    answers: { other: { kind: "group_not_billable" } },
  });
  expect(await resubscribeSpace(deps, REQUEST)).toEqual({
    kind: "resubscribed",
  });
  expect(log).toEqual([
    "fund other for space-1",
    "finish other",
    "purchase space1/personal for user-1",
    "fund bought for space-1",
    "finish bought",
  ]);
});

test("a retry after a failed delivery sends the held purchase instead of buying again", async () => {
  const down = new Error("offline");
  const first = fixture({ buy: "purchased", answers: { bought: down } });
  await expect(resubscribeSpace(first.deps, REQUEST)).rejects.toBe(down);
  // Nothing was finished, so the store keeps the purchase and holds it for the retry.
  expect(first.log).toEqual([
    "purchase space1/personal for user-1",
    "fund bought for space-1",
  ]);
  const retry = fixture({ held: ["bought"], buy: "purchased" });
  expect(await resubscribeSpace(retry.deps, REQUEST)).toEqual({
    kind: "resubscribed",
  });
  expect(retry.log).toEqual(["fund bought for space-1", "finish bought"]);
});

test("a Space the server cannot fund keeps the purchase it recorded and says so", async () => {
  const { log, deps } = fixture({
    buy: "purchased",
    answers: { bought: { kind: "group_not_billable" } },
  });
  expect(await resubscribeSpace(deps, REQUEST)).toEqual({
    kind: "not_billable",
  });
  expect(log.at(-1)).toBe("finish bought");
});

test.each(["cancelled", "pending", "unavailable", "failed"] as const)(
  "a purchase the store answers %s sends nothing to the server",
  async (kind) => {
    const { log, deps } = fixture({ buy: { kind } });
    expect(await resubscribeSpace(deps, REQUEST)).toEqual({ kind });
    expect(log).toEqual(["purchase space1/personal for user-1"]);
  },
);

test("a subscription the account holds that funds no paused Space is reported, not bought again", async () => {
  const { log, deps } = fixture({ buy: { kind: "already_owned" } });
  expect(await resubscribeSpace(deps, REQUEST)).toEqual({
    kind: "already_subscribed",
  });
  expect(log).toEqual(["purchase space1/personal for user-1"]);
});

test("a purchase the server cannot accept yet stays unfinished, so the store hands it over again", async () => {
  for (const [answer, outcome] of [
    [{ kind: "pending" }, { kind: "pending" }],
    [
      { kind: "refused", reason: "wrong_account" },
      { kind: "refused", reason: "wrong_account" },
    ],
    [{ kind: "unavailable" }, { kind: "unavailable" }],
  ] as const) {
    const { log, deps } = fixture({
      buy: "purchased",
      answers: { bought: answer },
    });
    expect(await resubscribeSpace(deps, REQUEST)).toEqual(outcome);
    expect(log).toEqual([
      "purchase space1/personal for user-1",
      "fund bought for space-1",
    ]);
  }
});

test("a held purchase that is waiting, refused or unavailable is reported and not bought over", async () => {
  for (const [answer, outcome] of [
    [{ kind: "pending" }, { kind: "pending" }],
    [
      { kind: "refused", reason: "wrong_account" },
      { kind: "refused", reason: "wrong_account" },
    ],
    [{ kind: "unavailable" }, { kind: "unavailable" }],
  ] as const) {
    const { log, deps } = fixture({
      held: ["a"],
      buy: "purchased",
      answers: { a: answer },
    });
    expect(await resubscribeSpace(deps, REQUEST)).toEqual(outcome);
    expect(log.some((line) => line.startsWith("purchase"))).toBe(false);
  }
});

test("each outcome has its words for the screen, and a cancelled purchase has none", () => {
  const words = (outcome: Parameters<typeof resubscribeText>[0]) =>
    resubscribeText(outcome, "ios");
  expect(words({ kind: "cancelled" })).toBe("");
  expect(words({ kind: "resubscribed" })).toContain("paid again");
  expect(words({ kind: "pending" })).toContain("App Store");
  expect(resubscribeText({ kind: "pending" }, "android")).toContain(
    "Google Play",
  );
  expect(words({ kind: "not_billable" })).toContain("start a new Space");
  expect(words({ kind: "already_subscribed" })).toContain(
    "already runs a Space",
  );
  expect(words({ kind: "failed" })).toContain("did not go through");
  expect(words({ kind: "unavailable" })).toContain("not available");
  expect(words({ kind: "refused", reason: "wrong_account" })).toContain(
    "another account",
  );
});

test("the deletion confirmation tells an App Store subscriber to cancel in Settings, and says Google Play is cancelled for them", () => {
  const one = (
    store: "app_store" | "google_play",
    state: "active" | "lapsed",
  ) => ({
    store,
    state,
  });
  expect(
    deletionSubscriptionNote([one("app_store", "active")], "ios"),
  ).toContain("cancel it in Settings");
  // The Apple subscription counts whichever phone the account is deleted from.
  expect(
    deletionSubscriptionNote([one("app_store", "active")], "android"),
  ).toContain("App Store subscription");
  expect(
    deletionSubscriptionNote([one("google_play", "active")], "android"),
  ).toBe(
    "Your Google Play subscription is cancelled for you when your account is deleted.",
  );
  const both = deletionSubscriptionNote(
    [one("app_store", "active"), one("google_play", "active")],
    "ios",
  );
  expect(both).toContain("Settings");
  expect(both).toContain("Google Play");
  // Ended subscriptions, or none, need no words; an unknown list on an iPhone assumes the App Store.
  expect(deletionSubscriptionNote([one("app_store", "lapsed")], "ios")).toBe(
    "",
  );
  expect(deletionSubscriptionNote([], "android")).toBe("");
  expect(deletionSubscriptionNote(null, "ios")).toContain("Settings");
  expect(deletionSubscriptionNote(null, "android")).toBe("");
});

test("only the owner of a paused Space is offered Resubscribe", () => {
  expect(canResubscribe({ status: "paused", role: "owner" })).toBe(true);
  for (const [status, role] of [
    ["active", "owner"],
    ["provisioning", "owner"],
    ["expired", "owner"],
    ["paused", "admin"],
    ["paused", "member"],
  ] as const)
    expect(canResubscribe({ status, role })).toBe(false);
});

test("a Space is resubscribed on the plan it was last paid with, in the lowest slot the store account does not hold", () => {
  const paid = (
    groupId: string | null,
    plan: "personal" | "team" | "company",
    slot: number,
    state: "active" | "lapsed" = "active",
  ) => ({
    groupId,
    plan,
    slot,
    state,
    store: "google_play" as const,
    accessUntil: NOW + 1000,
  });
  const subscriptions = [
    paid("space-2", "company", 2),
    // Space 1 lapsed on Team in slot 1, so its slot is free again.
    paid("space-1", "team", 1, "lapsed"),
  ];
  expect(productForSpace(subscriptions, "space-1", CHOICE, NOW)).toEqual({
    productId: "space1",
    basePlan: "team",
  });
  // Another Space took slot 1 meanwhile: the next free slot is 3, which this build does not offer.
  expect(
    productForSpace(
      [paid("space-3", "personal", 1), ...subscriptions],
      "space-1",
      CHOICE,
      NOW,
    ),
  ).toBeNull();
  // No subscription names the Space: Personal, in the lowest free slot.
  expect(productForSpace([], "space-9", CHOICE, NOW)).toEqual({
    productId: "space1",
    basePlan: "personal",
  });
});
