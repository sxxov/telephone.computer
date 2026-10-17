import { expect, test } from "bun:test";
import type { StorePurchase } from "@common/contracts/http/billing";
import {
  changePlan,
  type ChangeOutcome,
} from "../../../packages/client/messenger/src/features/billing/change";
import {
  changeAvailability,
  type ChangeAvailability,
} from "../../../packages/client/messenger/src/features/billing/change-state";
import { storeChoice } from "../../../packages/client/messenger/src/features/billing/config";
import type { BillingApi } from "../../../packages/client/messenger/src/features/billing/credit";
import { changeDirection } from "../../../packages/client/messenger/src/features/billing/direction";
import type {
  PurchaseOutcome,
  Subscription,
} from "../../../packages/client/messenger/src/features/billing/requests";
import type {
  StoreChange,
  StoreChangeResult,
  StorePort,
} from "../../../packages/client/messenger/src/features/billing/store";
import { changeText } from "../../../packages/client/messenger/src/features/billing/text";
import type { SpaceSubscription } from "../../../packages/client/messenger/src/features/billing/useSpaceSubscription";

// Changing a Space's plan in the store (BP-07, C134): which way a change goes, what the store is asked, and what
// each answer comes to. The store and the server are fakes that record what they were asked, in order.
const NOW = 5_000;
const RENEWS = NOW + 20_000;
const ANDROID = storeChoice({ mode: "store", slots: 3 }, "android");
const IOS = storeChoice({ mode: "store", slots: 3 }, "ios");
const REQUEST = { groupId: "group-1", accountId: "user-1" } as const;

const sub = (overrides: r<Partial<Subscription>> = {}): Subscription => ({
  subscriptionId: "sub-2",
  store: "google_play",
  productId: "space2",
  plan: "team",
  slot: 2,
  state: "active",
  accessUntil: RENEWS,
  pendingPlan: null,
  groupId: "group-1",
  spaceAvailable: false,
  ...overrides,
});
const proofOf = (token: string): StorePurchase => ({
  store: "google_play",
  purchaseToken: token,
});

/** The server accepting a purchase as this subscription. */
const served = (subscription: r<Subscription>): PurchaseOutcome => ({
  kind: "verified",
  subscription: { ...subscription },
});

/** A fake store that answers a change with `answer`, and a server that answers each submitted token. */
function fixture(
  options: {
    subscriptions?: Subscription[];
    answer?: StoreChangeResult | "purchased";
    verifiedAs?: PurchaseOutcome;
    choice?: typeof ANDROID;
  } = {},
) {
  const log: string[] = [];
  const asked: StoreChange[] = [];
  const choice = options.choice ?? ANDROID;
  const store: StorePort = {
    prices: () => Promise.resolve(new Map()),
    held: () => {
      log.push("held");
      return Promise.resolve([]);
    },
    purchase: () => Promise.reject(new Error("A change is not a purchase")),
    change: (request) => {
      asked.push(request);
      const answer = options.answer ?? { kind: "cancelled" };
      return Promise.resolve(
        answer === "purchased"
          ? {
              kind: "purchased",
              proof: proofOf("new-token"),
              finish: () => {
                log.push("finish new-token");
                return Promise.resolve();
              },
            }
          : answer,
      );
    },
  };
  const api: BillingApi = {
    restore: () => Promise.resolve([]),
    submit: (purchase) => {
      log.push(
        `submit ${purchase.store === "google_play" ? purchase.purchaseToken : ""}`,
      );
      return Promise.resolve(options.verifiedAs ?? served(sub()));
    },
    subscriptions: () => Promise.resolve(options.subscriptions ?? [sub()]),
  };
  return { log, asked, deps: { store, api, ...choice, now: () => NOW } };
}

test.each([
  ["personal", "team", "upgrade"],
  ["personal", "company", "upgrade"],
  ["team", "company", "upgrade"],
  ["team", "personal", "downgrade"],
  ["company", "personal", "downgrade"],
  ["company", "team", "downgrade"],
  ["team", "team", null],
] as const)("a change from %s to %s is %s", (from, to, direction) => {
  expect(changeDirection(from, to)).toBe(direction);
});

test("an upgrade buys the sibling plan in the Space's own slot, and the store is told only after the server accepted it", async () => {
  const upgraded = sub({ plan: "company" });
  const { log, asked, deps } = fixture({
    answer: "purchased",
    verifiedAs: served(upgraded),
  });
  expect(await changePlan(deps, { ...REQUEST, plan: "company" })).toEqual({
    kind: "changed",
    plan: "company",
  });
  // Slot 2's product moves to the same slot's other base plan: never slot 1 or 3.
  expect(asked).toEqual([
    {
      from: { productId: "space2", basePlan: "team" },
      to: { productId: "space2", basePlan: "company" },
      direction: "upgrade",
      accountId: "user-1",
    },
  ]);
  expect(log).toEqual(["submit new-token", "finish new-token"]);
});

test("on iOS the slot's group gives the sibling product, and a downgrade says when it starts without a transaction to send", async () => {
  const bought = sub({
    store: "app_store",
    productId: "space3.company",
    slot: 3,
    plan: "company",
  });
  const { asked, log, deps } = fixture({
    subscriptions: [bought],
    answer: { kind: "scheduled" },
    choice: IOS,
  });
  expect(await changePlan(deps, { ...REQUEST, plan: "personal" })).toEqual({
    kind: "scheduled",
    plan: "personal",
    at: RENEWS,
  });
  expect(asked).toEqual([
    {
      from: { productId: "space3.company", basePlan: null },
      to: { productId: "space3.personal", basePlan: null },
      direction: "downgrade",
      accountId: "user-1",
    },
  ]);
  // The App Store's renewal record reaches the server by sending the transaction the Space still has.
  expect(log).toEqual(["held"]);
  // Play has no such record to fetch.
  const play = fixture({ answer: { kind: "scheduled" } });
  await changePlan(play.deps, { ...REQUEST, plan: "personal" });
  expect(play.log).toEqual([]);
});

test("a downgrade that comes back as the transaction the Space already had waits for the renewal, and finishes nothing", async () => {
  const { log, deps } = fixture({ answer: "purchased" });
  expect(await changePlan(deps, { ...REQUEST, plan: "personal" })).toEqual({
    kind: "scheduled",
    plan: "personal",
    at: RENEWS,
  });
  expect(log).toEqual(["submit new-token"]);
  // An upgrade the server reads as the old plan did not happen.
  const stuck = fixture({ answer: "purchased" });
  expect(await changePlan(stuck.deps, { ...REQUEST, plan: "company" })).toEqual(
    {
      kind: "failed",
    },
  );
  expect(stuck.log).toEqual(["submit new-token"]);
});

test("the same plan, and a Space with no paying subscription of this store, ask the store nothing", async () => {
  const same = fixture();
  expect(await changePlan(same.deps, { ...REQUEST, plan: "team" })).toEqual({
    kind: "same_plan",
  });
  for (const subscriptions of [
    [],
    // Another Space's subscription, the other store's, and ones that no longer pay.
    [sub({ groupId: "group-2" })],
    [sub({ store: "app_store" })],
    [sub({ state: "lapsed" })],
    [sub({ state: "refunded" })],
    [sub({ accessUntil: NOW })],
    [sub({ groupId: null })],
  ]) {
    const none = fixture({ subscriptions });
    expect(
      await changePlan(none.deps, { ...REQUEST, plan: "company" }),
    ).toEqual({ kind: "no_subscription" });
    expect(none.asked).toEqual([]);
  }
  expect(same.asked).toEqual([]);
  // A grace period still pays.
  const grace = fixture({
    subscriptions: [sub({ state: "grace" })],
    answer: { kind: "cancelled" },
  });
  await changePlan(grace.deps, { ...REQUEST, plan: "company" });
  expect(grace.asked).toHaveLength(1);
});

test("a slot beyond the build's slots, and each answer the store or server gives that is not a change, come back as they are", async () => {
  const beyond = fixture({
    subscriptions: [sub({ slot: 4 })],
    answer: "purchased",
  });
  expect(
    await changePlan(beyond.deps, { ...REQUEST, plan: "company" }),
  ).toEqual({ kind: "unavailable" });
  expect(beyond.asked).toEqual([]);
  const passed: [StoreChangeResult, ChangeOutcome][] = [
    [{ kind: "cancelled" }, { kind: "cancelled" }],
    [{ kind: "pending" }, { kind: "pending" }],
    [{ kind: "unavailable" }, { kind: "unavailable" }],
    [{ kind: "not_held" }, { kind: "not_held" }],
    [{ kind: "failed" }, { kind: "failed" }],
    // Changing is never a purchase the account already owns.
    [{ kind: "already_owned" }, { kind: "failed" }],
  ];
  for (const [answer, outcome] of passed)
    expect(
      await changePlan(fixture({ answer }).deps, {
        ...REQUEST,
        plan: "company",
      }),
    ).toEqual(outcome);
  const served: [PurchaseOutcome, ChangeOutcome][] = [
    [
      { kind: "refused", reason: "wrong_account" },
      { kind: "refused", reason: "wrong_account" },
    ],
    [{ kind: "pending" }, { kind: "pending" }],
    [{ kind: "unavailable" }, { kind: "unavailable" }],
    [{ kind: "group_not_billable" }, { kind: "failed" }],
  ];
  for (const [verifiedAs, outcome] of served) {
    const refused = fixture({ answer: "purchased", verifiedAs });
    expect(
      await changePlan(refused.deps, { ...REQUEST, plan: "company" }),
    ).toEqual(outcome);
    // Not accepted, so the store is not told the transaction was delivered.
    expect(refused.log).toEqual(["submit new-token"]);
  }
});

const SPACE = (overrides: r<Partial<SpaceSubscription>> = {}) =>
  ({
    plan: "team",
    slot: 2,
    store: "google_play",
    state: "active",
    accessUntil: RENEWS,
    pendingPlan: null,
    ...overrides,
  }) satisfies SpaceSubscription;
const BASE = {
  loading: false,
  storeName: "google_play",
  pilot: false,
  now: NOW,
} as const;

test("only a paying subscription of this phone's store can be changed here; the others say why not, and a waiting downgrade shows with its day", () => {
  const cases: [
    Parameters<typeof changeAvailability>[0],
    ChangeAvailability,
  ][] = [
    [
      { ...BASE, subscription: SPACE() },
      { kind: "store", pending: null },
    ],
    // Until the subscriptions are known, nothing is said.
    [{ ...BASE, loading: true, subscription: null }, { kind: "loading" }],
    // An operator's grant has no subscription, and a pilot build funds every Space that way.
    [
      { ...BASE, subscription: null },
      { kind: "fixed", reason: "granted" },
    ],
    [
      { ...BASE, pilot: true, subscription: SPACE() },
      { kind: "fixed", reason: "granted" },
    ],
    [
      { ...BASE, storeName: "app_store", subscription: SPACE() },
      { kind: "fixed", reason: "other_store" },
    ],
    [
      { ...BASE, subscription: SPACE({ state: "lapsed" }) },
      { kind: "fixed", reason: "inactive" },
    ],
    [
      { ...BASE, subscription: SPACE({ accessUntil: NOW }) },
      { kind: "fixed", reason: "inactive" },
    ],
    [
      { ...BASE, subscription: SPACE({ state: "grace" }) },
      { kind: "store", pending: null },
    ],
    [
      { ...BASE, subscription: SPACE({ pendingPlan: "personal" }) },
      { kind: "store", pending: { plan: "personal", at: RENEWS } },
    ],
    // A pending plan equal to the current one is nothing pending.
    [
      { ...BASE, subscription: SPACE({ pendingPlan: "team" }) },
      { kind: "store", pending: null },
    ],
  ];
  for (const [input, expected] of cases)
    expect(changeAvailability(input)).toEqual(expected);
});

test("each way a change ends is told in words: what happened goes in the note, what went wrong in the status, and a cancel says nothing", () => {
  const day = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(new Date(RENEWS));
  expect(changeText({ kind: "changed", plan: "company" }, "ios")).toEqual({
    note: "Your plan is now Company.",
    status: "",
  });
  expect(
    changeText({ kind: "scheduled", plan: "personal", at: RENEWS }, "android")
      .note,
  ).toBe(
    `Your plan changes to Personal on ${day}. Until then you keep the plan you have.`,
  );
  expect(changeText({ kind: "cancelled" }, "ios")).toEqual({
    note: "",
    status: "",
  });
  expect(changeText({ kind: "pending" }, "ios").note).toContain("App Store");
  expect(changeText({ kind: "pending" }, "android").note).toContain(
    "Google Play",
  );
  for (const outcome of [
    { kind: "refused", reason: "invalid_proof" },
    { kind: "same_plan" },
    { kind: "no_subscription" },
    { kind: "not_held" },
    { kind: "unavailable" },
    { kind: "failed" },
  ] as const) {
    const said = changeText(outcome, "ios");
    expect(said.note).toBe("");
    expect(said.status).not.toBe("");
  }
});
