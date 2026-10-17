import { expect, test } from "bun:test";
import type { StorePurchase } from "@common/contracts/http/billing";
import { STORE_RESTORE_MAX } from "@common/contracts/limits";
import { storeChoice } from "../../../packages/client/messenger/src/features/billing/config";
import {
  ensureCredit,
  restoreCredit,
  type BillingApi,
} from "../../../packages/client/messenger/src/features/billing/credit";
import type {
  PurchaseOutcome,
  Subscription,
} from "../../../packages/client/messenger/src/features/billing/requests";
import type {
  HeldPurchase,
  StorePort,
  StorePurchaseResult,
} from "../../../packages/client/messenger/src/features/billing/store";

// Getting a Space to create through the store (P3-19, C129): the purchase states the screens show. The store and
// the server are fakes that record what they were asked, in order.
const REQUEST = { plan: "personal", accountId: "user-1" } as const;
// An Android build with two slots: a product is `space<N>` and its base plan is the plan.
const CHOICE = storeChoice({ mode: "store", slots: 2 }, "android");
const NOW = 5_000;
const proof = (token: string): StorePurchase => ({
  store: "google_play",
  purchaseToken: token,
});
const subscription = (spaceAvailable: boolean, slot = 1): Subscription => ({
  subscriptionId: `sub-${slot}`,
  store: "google_play",
  productId: `space${slot}`,
  plan: "personal",
  slot,
  state: "active",
  accessUntil: NOW + 1000,
  pendingPlan: null,
  groupId: spaceAvailable ? null : "group-1",
  spaceAvailable,
});
const verified = (spaceAvailable: boolean): PurchaseOutcome => ({
  kind: "verified",
  subscription: subscription(spaceAvailable),
});

/** A fake store and server; `answers` is what the server says to each token, by default verified and unused. */
function fixture(
  options: {
    held?: string[];
    buy?: StorePurchaseResult | "purchased";
    answers?: Record<string, PurchaseOutcome | Error>;
    listed?: () => boolean;
    /** Subscriptions the account already has, besides the one a verified purchase adds. */
    existing?: Subscription[];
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
  const credited = { value: false };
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
  const tokenOf = (purchase: r<StorePurchase>) =>
    purchase.store === "google_play" ? purchase.purchaseToken : "";
  const answerFor = (purchase: r<StorePurchase>) => {
    const answer = options.answers?.[tokenOf(purchase)] ?? verified(true);
    if (answer instanceof Error) throw answer;
    if (answer.kind === "verified" && answer.subscription.spaceAvailable)
      credited.value = true;
    return answer;
  };
  const api: BillingApi = {
    restore: (purchases) => {
      log.push(`restore ${purchases.map(tokenOf).join(",")}`);
      try {
        return Promise.resolve(purchases.map(answerFor));
      } catch (error) {
        return Promise.reject(error);
      }
    },
    submit: (purchase) => {
      log.push(`submit ${tokenOf(purchase)}`);
      try {
        return Promise.resolve(answerFor(purchase));
      } catch (error) {
        return Promise.reject(error);
      }
    },
    subscriptions: () =>
      Promise.resolve([
        ...(options.existing ?? []),
        ...((options.listed?.() ?? credited.value) ? [subscription(true)] : []),
      ]),
  };
  return {
    log,
    deps: { store, api, ...CHOICE, now: () => NOW },
  };
}

test("a purchase goes to the server, and the store is told only after the server accepted it", async () => {
  const { log, deps } = fixture({ buy: "purchased" });
  expect(await ensureCredit(deps, REQUEST)).toEqual({ kind: "ready" });
  expect(log).toEqual([
    "purchase space1/personal for user-1",
    "submit bought",
    "finish bought",
  ]);
});

test("the plan is bought in the lowest slot the store account does not hold, and a slot freed by a lapse is used again", async () => {
  // Slot 1 is held: the next Space buys slot 2, with the base plan the person chose.
  const second = fixture({
    buy: "purchased",
    existing: [subscription(false, 1)],
  });
  expect(
    await ensureCredit(second.deps, { plan: "company", accountId: "user-1" }),
  ).toEqual({ kind: "ready" });
  expect(second.log[0]).toBe("purchase space2/company for user-1");
  // Slot 1's subscription lapsed, so its slot is free again; slot 2 is held.
  const lapsed = { ...subscription(false, 1), state: "lapsed" } as const;
  const reused = fixture({
    buy: "purchased",
    existing: [lapsed, subscription(false, 2)],
  });
  await ensureCredit(reused.deps, { plan: "team", accountId: "user-1" });
  expect(reused.log[0]).toBe("purchase space1/team for user-1");
});

test("a store account that holds every slot the build offers buys nothing", async () => {
  const full = fixture({
    buy: "purchased",
    existing: [subscription(false, 1), subscription(false, 2)],
  });
  expect(await ensureCredit(full.deps, REQUEST)).toEqual({
    kind: "no_free_slot",
  });
  expect(full.log).toEqual([]);
  // A build with no slots has no product to buy.
  const none = fixture({ buy: "purchased" });
  const noSlots = storeChoice({ mode: "store", slots: 0 }, "android");
  expect(await ensureCredit({ ...none.deps, ...noSlots }, REQUEST)).toEqual({
    kind: "unavailable",
  });
  expect(none.log).toEqual([]);
});

test("an account that already has a Space to create is not charged again, and what the store holds is delivered first", async () => {
  const { log, deps } = fixture({ held: ["earlier"], buy: "purchased" });
  expect(await ensureCredit(deps, REQUEST)).toEqual({ kind: "ready" });
  expect(log).toEqual(["restore earlier", "finish earlier"]);
});

test("a retry after a failed delivery finishes the held purchase instead of buying again", async () => {
  const down = new Error("offline");
  const first = fixture({ buy: "purchased", answers: { bought: down } });
  await expect(ensureCredit(first.deps, REQUEST)).rejects.toBe(down);
  // Nothing was finished, so the store keeps the purchase and holds it for the retry.
  expect(first.log).toEqual([
    "purchase space1/personal for user-1",
    "submit bought",
  ]);
  const retry = fixture({ held: ["bought"], buy: "purchased" });
  expect(await ensureCredit(retry.deps, REQUEST)).toEqual({ kind: "ready" });
  expect(retry.log).toEqual(["restore bought", "finish bought"]);
});

test.each(["cancelled", "pending", "unavailable", "failed"] as const)(
  "a purchase the store answers %s sends nothing to the server",
  async (kind) => {
    const { log, deps } = fixture({ buy: { kind } });
    expect(await ensureCredit(deps, REQUEST)).toEqual({ kind });
    expect(log).toEqual(["purchase space1/personal for user-1"]);
  },
);

test("a purchase the server cannot accept stays unfinished, so the store hands it over again", async () => {
  for (const [answer, outcome] of [
    [{ kind: "pending" }, { kind: "pending" }],
    [
      { kind: "refused", reason: "wrong_account" },
      { kind: "refused", reason: "wrong_account" },
    ],
    [{ kind: "unavailable" }, { kind: "unavailable" }],
    [{ kind: "group_not_billable" }, { kind: "failed" }],
  ] as const) {
    const { log, deps } = fixture({
      buy: "purchased",
      answers: { bought: answer },
    });
    expect(await ensureCredit(deps, REQUEST)).toEqual(outcome);
    expect(log).toEqual([
      "purchase space1/personal for user-1",
      "submit bought",
    ]);
  }
});

test("a verified purchase whose subscription already funds a Space is finished but makes no new Space", async () => {
  const { log, deps } = fixture({
    buy: "purchased",
    answers: { bought: verified(false) },
  });
  expect(await ensureCredit(deps, REQUEST)).toEqual({
    kind: "already_subscribed",
  });
  expect(log.at(-1)).toBe("finish bought");
});

test("a subscription the account already holds is its own purchase to send, not one to buy again", async () => {
  const same = fixture({
    buy: { kind: "already_owned" },
    held: ["owned"],
    answers: { owned: verified(false) },
  });
  expect(await ensureCredit(same.deps, REQUEST)).toEqual({
    kind: "already_subscribed",
  });
  expect(same.log).toEqual([
    "restore owned",
    "finish owned",
    "purchase space1/personal for user-1",
  ]);
  // It funds nothing yet: the owner of the store account may create the Space.
  let calls = 0;
  const free = fixture({
    buy: { kind: "already_owned" },
    listed: () => ++calls > 1,
  });
  expect(await ensureCredit(free.deps, REQUEST)).toEqual({ kind: "ready" });
});

test("a held purchase that is waiting, refused or unavailable is reported and not bought over", async () => {
  const waiting = fixture({
    held: ["a"],
    answers: { a: { kind: "pending" } },
    buy: "purchased",
  });
  expect(await ensureCredit(waiting.deps, REQUEST)).toEqual({
    kind: "pending",
  });
  const other = fixture({
    held: ["a"],
    answers: { a: { kind: "refused", reason: "wrong_account" } },
    buy: "purchased",
  });
  expect(await ensureCredit(other.deps, REQUEST)).toEqual({
    kind: "refused",
    reason: "wrong_account",
  });
  const off = fixture({
    held: ["a"],
    answers: { a: { kind: "unavailable" } },
    buy: "purchased",
  });
  expect(await ensureCredit(off.deps, REQUEST)).toEqual({
    kind: "unavailable",
  });
  for (const one of [waiting, other, off])
    expect(one.log.some((line) => line.startsWith("purchase"))).toBe(false);
});

test("restore sends what the store holds and says what it found", async () => {
  const found = fixture({ held: ["a", "b"] });
  expect(await restoreCredit(found.deps)).toEqual({ kind: "restored" });
  expect(found.log).toEqual(["restore a,b", "finish a", "finish b"]);
  expect(await restoreCredit(fixture().deps)).toEqual({ kind: "none" });
  expect(
    await restoreCredit(
      fixture({ held: ["a"], answers: { a: { kind: "pending" } } }).deps,
    ),
  ).toEqual({ kind: "pending" });
  expect(
    await restoreCredit(
      fixture({
        held: ["a"],
        answers: { a: { kind: "refused", reason: "wrong_account" } },
      }).deps,
    ),
  ).toEqual({ kind: "other_account" });
  expect(
    await restoreCredit(
      fixture({ held: ["a"], answers: { a: { kind: "unavailable" } } }).deps,
    ),
  ).toEqual({ kind: "unavailable" });
  // Purchases already funding a Space leave nothing to create.
  expect(
    await restoreCredit(
      fixture({ held: ["a"], answers: { a: verified(false) } }).deps,
    ),
  ).toEqual({ kind: "none" });
});

test("what the store holds goes to the server in batches of what one request takes, each answer finishing its own purchase", async () => {
  const tokens = Array.from(
    { length: STORE_RESTORE_MAX + 2 },
    (_, index) => `held-${index}`,
  );
  const { log, deps } = fixture({ held: tokens });
  expect(await restoreCredit(deps)).toEqual({ kind: "restored" });
  const requests = log.filter((line) => line.startsWith("restore "));
  expect(requests.map((line) => line.split(",").length)).toEqual([
    STORE_RESTORE_MAX,
    2,
  ]);
  expect(log.filter((line) => line.startsWith("finish "))).toHaveLength(
    tokens.length,
  );
});
