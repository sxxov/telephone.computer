import { STORE_SLOTS_MAX } from "@common/contracts/limits";
import {
  monthBefore,
  PlanId,
  STORE_PLAN_IDS,
  STORE_PLANS,
  StorePlanId,
  storeProductIds,
} from "@common/contracts/plans";
import { type } from "arktype";
import { expect, test } from "bun:test";

// The plan catalogue and the product scheme (BP-01, C134).
test("the catalogue is the owner's three store plans, growing in seats and messages, with the gift per seat", () => {
  expect(STORE_PLAN_IDS).toEqual(["personal", "team", "company"]);
  expect(STORE_PLANS).toEqual({
    personal: {
      seats: 1,
      monthlyMessages: 50_000,
      giftPerSeat: 10_000,
      support: "standard",
    },
    team: {
      seats: 10,
      monthlyMessages: 1_000_000,
      giftPerSeat: 10_000,
      support: "priority",
    },
    company: {
      seats: 100,
      monthlyMessages: 5_000_000,
      giftPerSeat: 10_000,
      support: "on_call",
    },
  });
  for (const id of STORE_PLAN_IDS) expect(StorePlanId(id)).toBe(id);
  // Enterprise is an entitlement's plan but has no store product.
  expect(PlanId("enterprise")).toBe("enterprise");
  expect(StorePlanId("enterprise")).toBeInstanceOf(type.errors);
});

test("a slot and plan name an Apple product, and a Play subscription with a base plan", () => {
  expect(storeProductIds(1, "personal")).toEqual({
    appStore: "space1.personal",
    googlePlay: { product: "space1", basePlan: "personal" },
  });
  expect(storeProductIds(STORE_SLOTS_MAX, "company")).toEqual({
    appStore: "space5.company",
    googlePlay: { product: "space5", basePlan: "company" },
  });
});

test("a billing period starts a month before it ends, on the same day and time, or the last day of a shorter month", () => {
  const at = (iso: string) => Date.parse(iso);
  expect(monthBefore(at("2026-10-17T12:30:15.250Z"))).toBe(
    at("2026-09-17T12:30:15.250Z"),
  );
  // Into the previous year.
  expect(monthBefore(at("2026-01-05T00:00:00Z"))).toBe(
    at("2025-12-05T00:00:00Z"),
  );
  // A month with no such day: the last day.
  expect(monthBefore(at("2026-03-31T10:00:00Z"))).toBe(
    at("2026-02-28T10:00:00Z"),
  );
  expect(monthBefore(at("2028-03-30T10:00:00Z"))).toBe(
    at("2028-02-29T10:00:00Z"),
  );
  expect(monthBefore(at("2026-05-31T23:59:59Z"))).toBe(
    at("2026-04-30T23:59:59Z"),
  );
  // A test clock near 1970 gives a time before it, which a period may hold.
  expect(monthBefore(1000 + 30 * 24 * 60 * 60 * 1000)).toBeLessThan(0);
});
