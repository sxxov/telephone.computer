import { expect, test } from "bun:test";
import {
  liveBillingConfig,
  storeChoice,
} from "../../../packages/client/messenger/src/features/billing/config";
import {
  creditText,
  restoreNote,
} from "../../../packages/client/messenger/src/features/billing/text";

/** The build's mode with these settings in the environment (they are embedded at build time). */
function configFor(
  settings: r<{ pilot?: string | undefined; slots?: string | undefined }>,
) {
  const keys = {
    EXPO_PUBLIC_PILOT_GRANTS: settings.pilot,
    EXPO_PUBLIC_STORE_SLOTS: settings.slots,
  };
  const previous = { ...process.env };
  for (const [key, value] of Object.entries(keys))
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  try {
    return liveBillingConfig();
  } finally {
    for (const key of Object.keys(keys))
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
  }
}

test("a build buys through the store unless it is a pilot build, with as many slots as the owner created", () => {
  expect(configFor({ pilot: "1", slots: "2" })).toEqual({ mode: "pilot" });
  for (const pilot of [undefined, "", "0", "true"])
    expect(configFor({ pilot, slots: "2" })).toEqual({
      mode: "store",
      slots: 2,
    });
  expect(configFor({ slots: "5" })).toEqual({ mode: "store", slots: 5 });
  // No setting, or one that is not a number of slots a store account holds, offers none.
  for (const slots of [undefined, "", "0", "6", "-1", "two", "1.5", "100"])
    expect(configFor({ slots })).toEqual({ mode: "store", slots: 0 });
});

test("a store build's products are space<N>.<plan> on iOS, and a space<N> subscription with a base plan per plan on Android", () => {
  const config = { mode: "store", slots: 2 } as const;
  const ios = storeChoice(config, "ios");
  const android = storeChoice(config, "android");
  expect(ios.storeName).toBe("app_store");
  expect(android.storeName).toBe("google_play");
  expect(ios.productFor(1, "personal")).toEqual({
    productId: "space1.personal",
    basePlan: null,
  });
  expect(ios.productFor(2, "company")).toEqual({
    productId: "space2.company",
    basePlan: null,
  });
  expect(android.productFor(2, "team")).toEqual({
    productId: "space2",
    basePlan: "team",
  });
  // A slot the owner has not created, or that is not a slot, has no product.
  for (const slot of [0, 3, 1.5, -1]) {
    expect(ios.productFor(slot, "personal")).toBeNull();
    expect(android.productFor(slot, "personal")).toBeNull();
  }
  // The ids a build picks its own purchases out by.
  expect([...ios.productIds].sort()).toEqual([
    "space1.company",
    "space1.personal",
    "space1.team",
    "space2.company",
    "space2.personal",
    "space2.team",
  ]);
  expect([...android.productIds].sort()).toEqual(["space1", "space2"]);
  expect(storeChoice({ mode: "store", slots: 0 }, "ios").productIds.size).toBe(
    0,
  );
});

test("each purchase state says what happened in words, and a cancel says nothing", () => {
  for (const platform of ["ios", "android"] as const) {
    expect(creditText({ kind: "ready" }, platform)).toBe("");
    expect(creditText({ kind: "cancelled" }, platform)).toBe("");
    for (const kind of [
      "pending",
      "already_subscribed",
      "no_free_slot",
      "unavailable",
      "failed",
    ] as const)
      expect(creditText({ kind }, platform)).not.toBe("");
    expect(
      creditText({ kind: "refused", reason: "wrong_account" }, platform),
    ).toContain("another account");
    expect(
      creditText({ kind: "refused", reason: "invalid_proof" }, platform),
    ).toContain("restore");
  }
  expect(creditText({ kind: "pending" }, "ios")).toContain("App Store");
  expect(creditText({ kind: "pending" }, "android")).toContain("Google Play");
  for (const kind of [
    "restored",
    "none",
    "pending",
    "other_account",
    "unavailable",
  ] as const)
    expect(restoreNote({ kind }, "ios")).not.toBe("");
  expect(restoreNote({ kind: "none" }, "ios")).toBe(
    "No earlier purchase found for this Apple Account.",
  );
  expect(restoreNote({ kind: "none" }, "android")).toContain("Google Account");
  expect(restoreNote({ kind: "restored" }, "ios")).toContain(
    "create your Space",
  );
});
