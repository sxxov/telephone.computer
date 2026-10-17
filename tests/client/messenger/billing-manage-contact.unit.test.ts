import { expect, test } from "bun:test";
import {
  manageSubscription,
  playSku,
  type ManagePort,
} from "../../../packages/client/messenger/src/features/billing/manage";
import {
  contactEnterprise,
  enterpriseEmail,
} from "../../../packages/client/messenger/src/features/groups/contact";

// Enterprise's Contact us and the way into the store's own subscription
// management (BP-05, C134). Both are plain functions behind the Plans screens:
// the address is a build setting, and the store's sheet or page is a port.

const PLACEHOLDER = "enterprise@telephone.computer";
const IOS_URL = "https://apps.apple.com/account/subscriptions";
const ANDROID_URL = "https://play.google.com/store/account/subscriptions";

test("Contact us writes to the address in the build's setting, and to the placeholder when the setting is unset, blank or not one address", () => {
  expect(enterpriseEmail("sales@acme.example")).toBe("sales@acme.example");
  expect(enterpriseEmail("  sales@acme.example \n")).toBe("sales@acme.example");
  for (const unusable of [
    undefined,
    "",
    "   ",
    "sales",
    "sales@acme",
    "a@b.example, c@d.example",
    "Sales <sales@acme.example>",
    "two words@acme.example",
  ])
    expect(enterpriseEmail(unusable)).toBe(PLACEHOLDER);
  // The placeholder is no mailbox the owner has said exists: it is what an unset build writes to, and nothing else.
  expect(PLACEHOLDER).toMatch(/^enterprise@/u);
});

test("the mail link carries the address and a subject, and a mail app that would not open is reported and the address said in words", async () => {
  const opened: string[] = [];
  const told: string[] = [];
  const reported: unknown[] = [];
  contactEnterprise(
    {
      openURL: (url: string) => {
        opened.push(url);
        return Promise.resolve(true);
      },
    },
    "sales@acme.example",
    (error) => reported.push(error),
    (message) => told.push(message),
  );
  await Promise.resolve();
  expect(opened).toEqual([
    "mailto:sales@acme.example?subject=Enterprise%20plan",
  ]);
  expect(told).toEqual([]);
  const refusal = new Error("no mail app");
  contactEnterprise(
    { openURL: () => Promise.reject(refusal) },
    "sales@acme.example",
    (error) => reported.push(error),
    (message) => told.push(message),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(reported).toEqual([refusal]);
  // The address is in the words, so the person can write from anywhere.
  expect(told).toEqual([
    "Could not open your mail app. You can write to sales@acme.example.",
  ]);
});

/** The store's own pages as a test sees them: what was asked of the port and of Linking, in order. */
function manage(
  failing: "none" | "port" | "both" = "none",
  platform: "ios" | "android" = "ios",
) {
  const calls: string[] = [];
  const reported: unknown[] = [];
  const port: ManagePort = {
    showSheet: () => {
      calls.push("sheet");
      return failing === "none"
        ? Promise.resolve()
        : Promise.reject(new Error("no sheet"));
    },
    openPlay: (target) => {
      calls.push(`play ${target.skuAndroid} ${target.packageNameAndroid}`);
      return failing === "none"
        ? Promise.resolve()
        : Promise.reject(new Error("no page"));
    },
  };
  const deps = {
    platform,
    port,
    linking: {
      openURL: (url: string) => {
        calls.push(`url ${url}`);
        return failing === "both"
          ? Promise.reject(new Error("no browser"))
          : Promise.resolve(true);
      },
    },
    report: (error: unknown) => reported.push(error),
  };
  return { calls, reported, deps };
}

const PLAY = { sku: "space2", packageName: "computer.telephone.messenger" };

test("on iOS the plan is managed in StoreKit's own sheet over the app, with no address opened", async () => {
  const run = manage();
  await manageSubscription(run.deps, { sku: null, packageName: null });
  expect(run.calls).toEqual(["sheet"]);
  expect(run.reported).toEqual([]);
});

test("on Android the plan is managed on the slot's subscription page in Play, named by its id and the app's package", async () => {
  const run = manage("none", "android");
  await manageSubscription(run.deps, PLAY);
  expect(run.calls).toEqual(["play space2 computer.telephone.messenger"]);
  expect(run.reported).toEqual([]);
});

test("when the store's own sheet or page fails the store's address opens instead, and the failure is reported", async () => {
  const ios = manage("port");
  await manageSubscription(ios.deps, { sku: null, packageName: null });
  expect(ios.calls).toEqual(["sheet", `url ${IOS_URL}`]);
  expect(ios.reported).toHaveLength(1);
  const android = manage("port", "android");
  await manageSubscription(android.deps, PLAY);
  expect(android.calls).toEqual([
    "play space2 computer.telephone.messenger",
    `url ${ANDROID_URL}`,
  ]);
  expect(android.reported).toHaveLength(1);
});

test("Android without a subscription to name opens the store's list of subscriptions, and an address that will not open is reported", async () => {
  for (const target of [
    { sku: null, packageName: PLAY.packageName },
    { sku: PLAY.sku, packageName: null },
    { sku: null, packageName: null },
  ]) {
    const run = manage("none", "android");
    await manageSubscription(run.deps, target);
    expect(run.calls).toEqual([`url ${ANDROID_URL}`]);
    // Nothing failed: there was only nothing to name.
    expect(run.reported).toEqual([]);
  }
  const stuck = manage("both");
  await manageSubscription(stuck.deps, { sku: null, packageName: null });
  expect(stuck.calls).toEqual(["sheet", `url ${IOS_URL}`]);
  expect(stuck.reported).toHaveLength(2);
});

test("the Play subscription of a Space is its slot's id, and a subscription of the other store has no page in Play", () => {
  expect(playSku({ store: "google_play", slot: 1, plan: "personal" })).toBe(
    "space1",
  );
  expect(playSku({ store: "google_play", slot: 3, plan: "company" })).toBe(
    "space3",
  );
  expect(playSku({ store: "app_store", slot: 1, plan: "team" })).toBeNull();
  expect(playSku(null)).toBeNull();
});
