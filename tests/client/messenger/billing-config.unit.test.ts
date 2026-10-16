import { expect, test } from "bun:test";
import {
  liveBillingConfig,
  productFor,
} from "../../../packages/client/messenger/src/features/billing/config";
import {
  creditText,
  restoreNote,
} from "../../../packages/client/messenger/src/features/billing/text";

/** The build's mode with these settings in the environment (they are embedded at build time). */
function configFor(
  platform: "ios" | "android",
  settings: r<{
    pilot?: string | undefined;
    ios?: string | undefined;
    android?: string | undefined;
  }>,
) {
  const keys = {
    EXPO_PUBLIC_PILOT_GRANTS: settings.pilot,
    EXPO_PUBLIC_STORE_PRODUCTS_IOS: settings.ios,
    EXPO_PUBLIC_STORE_PRODUCTS_ANDROID: settings.android,
  };
  const previous = { ...process.env };
  for (const [key, value] of Object.entries(keys))
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  try {
    return liveBillingConfig(platform);
  } finally {
    for (const key of Object.keys(keys))
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
  }
}

function products(text: string | undefined) {
  const config = configFor("ios", { ios: text });
  if (config.mode !== "store") throw new Error("Expected the store");
  return config.products;
}

test("product ids come from plan.period pairs, and anything else in the setting is left out", () => {
  const found = products(
    " space.monthly = computer.space.m ,space.yearly=computer.space.y,plus.monthly=plus_m,plus.yearly=plus-y",
  );
  expect([...found]).toEqual([
    ["space.monthly", "computer.space.m"],
    ["space.yearly", "computer.space.y"],
    ["plus.monthly", "plus_m"],
    ["plus.yearly", "plus-y"],
  ]);
  expect(products(undefined).size).toBe(0);
  expect(products("").size).toBe(0);
  expect(
    products(
      "gold.monthly=x,space.weekly=y,space.monthly=,space.yearly=a b,plus.monthly=a=b",
    ).size,
  ).toBe(0);
});

test("a build buys through the store unless it is a pilot build, with each store's own product ids", () => {
  expect(configFor("ios", { pilot: "1" })).toEqual({ mode: "pilot" });
  for (const pilot of [undefined, "", "0", "true"])
    expect(configFor("ios", { pilot, ios: "space.monthly=a" })).toMatchObject({
      mode: "store",
    });
  const settings = {
    ios: "space.monthly=a,plus.yearly=b",
    android: "space.monthly=c",
  };
  const ios = configFor("ios", settings);
  const android = configFor("android", settings);
  if (ios.mode !== "store" || android.mode !== "store")
    throw new Error("Expected the store");
  expect(productFor(ios, "space", "monthly")).toBe("a");
  expect(productFor(ios, "plus", "yearly")).toBe("b");
  expect(productFor(ios, "space", "yearly")).toBeNull();
  expect(productFor(android, "space", "monthly")).toBe("c");
  expect(productFor(android, "plus", "yearly")).toBeNull();
  const empty = configFor("android", {});
  if (empty.mode !== "store") throw new Error("Expected the store");
  expect(productFor(empty, "space", "monthly")).toBeNull();
});

test("each purchase state says what happened in words, and a cancel says nothing", () => {
  for (const platform of ["ios", "android"] as const) {
    expect(creditText({ kind: "ready" }, platform)).toBe("");
    expect(creditText({ kind: "cancelled" }, platform)).toBe("");
    for (const kind of [
      "pending",
      "already_subscribed",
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
