import { expect, test } from "bun:test";
import { planOffers } from "../../../packages/client/messenger/src/features/groups/plans";
import { storeChoice } from "../../../packages/client/messenger/src/features/billing/config";
import { planPrices } from "../../../packages/client/messenger/src/features/billing/prices";
import { lowestFreeSlot } from "../../../packages/client/messenger/src/features/billing/slots";
import type { StorePort } from "../../../packages/client/messenger/src/features/billing/store";

// Choosing a store slot for a new Space, and the plan copy and prices the Plans screen is built on (BP-01, C134).
const NOW = 10_000;
const held = (
  slot: number,
  overrides: Partial<Parameters<typeof lowestFreeSlot>[0][number]> = {},
) => ({
  store: "app_store" as const,
  slot,
  state: "active" as const,
  accessUntil: NOW + 1,
  ...overrides,
});

test("the lowest slot no active subscription of the store holds is the next Space's", () => {
  expect(lowestFreeSlot([], "app_store", 5, NOW)).toBe(1);
  expect(lowestFreeSlot([held(1)], "app_store", 5, NOW)).toBe(2);
  // Slots need not be taken in order: a gap is the lowest free slot.
  expect(lowestFreeSlot([held(1), held(3)], "app_store", 5, NOW)).toBe(2);
  expect(lowestFreeSlot([held(2), held(3)], "app_store", 5, NOW)).toBe(1);
  // A grace period still holds its slot.
  expect(
    lowestFreeSlot([held(1, { state: "grace" })], "app_store", 5, NOW),
  ).toBe(2);
});

test("a slot is free again once its subscription ended, and a subscription of the other store holds nothing here", () => {
  for (const state of ["lapsed", "refunded", "revoked"] as const)
    expect(lowestFreeSlot([held(1, { state })], "app_store", 5, NOW)).toBe(1);
  // Paid access that ran out, whatever the state last said.
  expect(
    lowestFreeSlot([held(1, { accessUntil: NOW })], "app_store", 5, NOW),
  ).toBe(1);
  expect(
    lowestFreeSlot([held(1, { store: "google_play" })], "app_store", 5, NOW),
  ).toBe(1);
  expect(
    lowestFreeSlot([held(1, { store: "google_play" })], "google_play", 5, NOW),
  ).toBe(2);
});

test("no slot is free once the build's slots are all held, or when it has none", () => {
  const all = [held(1), held(2), held(3)];
  expect(lowestFreeSlot(all, "app_store", 3, NOW)).toBeNull();
  expect(lowestFreeSlot(all, "app_store", 4, NOW)).toBe(4);
  expect(lowestFreeSlot([], "app_store", 0, NOW)).toBeNull();
});

test("the plan cards come from the catalogue, and a price appears only once the store gave it", () => {
  const offers = planOffers({ team: "RM 899.00" });
  expect(offers.map((one) => [one.id, one.name, one.price])).toEqual([
    ["personal", "Personal", null],
    ["team", "Team", "RM 899.00"],
    ["company", "Company", null],
  ]);
  expect(offers.map((one) => one.features)).toEqual([
    [
      "1 seat, just you",
      "50,000 AI-memorised messages a month",
      "A one-time gift of 10,000 messages for your chat history",
    ],
    [
      "10 seats: you and 9 others",
      "1,000,000 AI-memorised messages a month",
      "A one-time gift of 100,000 messages for your chat history",
      "Priority support",
    ],
    [
      "100 seats: you and 99 others",
      "5,000,000 AI-memorised messages a month",
      "A one-time gift of 1,000,000 messages for your chat history",
      "On-call support",
    ],
  ]);
  expect(offers.map((one) => [one.seats, one.monthlyMessages])).toEqual([
    [1, 50_000],
    [10, 1_000_000],
    [100, 5_000_000],
  ]);
});

test("the store's price for each plan is looked up in the first slot, and a build with no slots asks nothing", async () => {
  const asked: string[][] = [];
  const store = {
    prices: (products: readonly { productId: string }[]) => {
      asked.push(products.map((one) => one.productId));
      return Promise.resolve(
        new Map([
          ["space1.personal", "$20.00"],
          ["space1.company", "$999.99"],
        ]),
      );
    },
  } as unknown as StorePort;
  const choice = storeChoice({ mode: "store", slots: 3 }, "ios");
  expect(await planPrices(store, choice)).toEqual({
    personal: "$20.00",
    company: "$999.99",
  });
  expect(asked).toEqual([["space1.personal", "space1.team", "space1.company"]]);
  expect(
    await planPrices(store, storeChoice({ mode: "store", slots: 0 }, "ios")),
  ).toEqual({});
  expect(asked).toHaveLength(1);
});
