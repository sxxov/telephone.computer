import { PACKAGE_NAME } from "./credentials/google";
import type { Place } from "./credentials/types";
import type { Vault } from "./credentials/vault";
import { environmentOf, type Profile } from "./profile";

// The values that follow from the owner's choices and credentials, written on every run so they never go stale: the
// public origins the app calls, which sign-in audiences the API accepts, the store products, and the switches a free
// Apple account build needs. A value whose feature is off is removed.

/** The plans each store slot sells (C134); deploy/stores.md names the products after them. */
const PLANS = ["personal", "team", "company"] as const;

const slots = (count: number) =>
  Array.from({ length: count }, (_unused, index) => index + 1);

/**
 * `STORE_PRODUCTS` for the slots the owner made in the consoles (deploy/stores.md): Apple sells `space<N>.<plan>` in
 * each slot's group, Google one subscription `space<N>` with a base plan per plan.
 */
function storeProducts(
  count: number,
  stores: r<{ appStore: boolean; googlePlay: boolean }>,
): string {
  const appStore = Object.fromEntries(
    slots(count).flatMap((slot) =>
      PLANS.map((plan) => [`space${slot}.${plan}`, [plan, slot]]),
    ),
  );
  const googlePlay = Object.fromEntries(
    slots(count).map((slot) => [
      `space${slot}`,
      Object.fromEntries(PLANS.map((plan) => [plan, [plan, slot]])),
    ]),
  );
  return JSON.stringify({
    ...(stores.appStore ? { app_store: appStore } : {}),
    ...(stores.googlePlay ? { google_play: googlePlay } : {}),
  });
}

type Derived = { key: string; places: readonly Place[]; value: string };

function storeValues(profile: r<Profile>, apiOrigin: string): Derived[] {
  const appStore = profile.features.storeBilling && profile.ios === "paid";
  const googlePlay =
    profile.features.storeBilling &&
    (profile.android === "aab" || profile.android === "both");
  const on = appStore || googlePlay;
  return [
    {
      key: "STORE_PRODUCTS",
      places: ["api"],
      value: on
        ? storeProducts(profile.storeSlots, { appStore, googlePlay })
        : "",
    },
    {
      key: "APP_STORE_BUNDLE_ID",
      places: ["api"],
      value: appStore ? PACKAGE_NAME : "",
    },
    {
      key: "PLAY_PACKAGE_NAME",
      places: ["api"],
      value: googlePlay ? PACKAGE_NAME : "",
    },
    {
      key: "PLAY_PUBSUB_AUDIENCE",
      places: ["api"],
      value: googlePlay ? `${apiOrigin}/webhooks/google-play` : "",
    },
    {
      key: "EXPO_PUBLIC_STORE_SLOTS",
      places: ["app"],
      value: on ? String(profile.storeSlots) : "",
    },
    // Without store products, Spaces are created on an operator grant (scripts/grant-pilot.ts).
    { key: "EXPO_PUBLIC_PILOT_GRANTS", places: ["app"], value: on ? "" : "1" },
  ];
}

/** Every derived value for the profile, given the owner's saved credentials. */
function derivedValues(profile: r<Profile>, vault: r<Vault>): Derived[] {
  const env = environmentOf(profile);
  const paid = profile.ios === "paid";
  const push = paid && profile.features.iosPush;
  const google = [
    vault.get("EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID", ["app"]),
    profile.ios === "skip"
      ? ""
      : vault.get("EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID", ["app"]),
  ].filter((id) => id !== "");
  return [
    { key: "EXPO_PUBLIC_CONTROL_URL", places: ["app"], value: env.origins.api },
    { key: "EXPO_PUBLIC_RELAY_URL", places: ["app"], value: env.origins.relay },
    // A free Apple account cannot sign Sign in with Apple, so its build leaves the entitlement and the button out.
    {
      key: "EXPO_PUBLIC_APPLE_SIGN_IN",
      places: ["app"],
      value: paid ? "" : "0",
    },
    { key: "GOOGLE_CLIENT_IDS", places: ["api"], value: google.join(",") },
    {
      key: "APPLE_CLIENT_IDS",
      places: ["api"],
      value: paid ? PACKAGE_NAME : "",
    },
    { key: "TURSO_ORGANIZATION", places: ["api"], value: profile.tursoOrg },
    { key: "TURSO_GROUP", places: ["api"], value: profile.tursoGroup },
    { key: "FLY_WORKER_APP", places: ["api"], value: profile.apps.workers },
    {
      key: "APNS_TEAM_ID",
      places: ["relay"],
      value: push ? vault.get("APPLE_TEAM_ID", ["signing"]) : "",
    },
    { key: "APNS_TOPIC", places: ["relay"], value: push ? PACKAGE_NAME : "" },
    ...storeValues(profile, env.origins.api),
    // Only a staging build asks the API whether its WhatsApp number may skip the Space purchase (C150); a production
    // build never sends the number.
    {
      key: "EXPO_PUBLIC_STAGING_PLAN_BYPASS",
      places: ["app"],
      value: env.kind === "staging" ? "1" : "",
    },
  ];
}

/** Writes the derived values (removing the empty ones) and returns the keys written. */
export function writeDerived(profile: r<Profile>, vault: Vault): string[] {
  const written: string[] = [];
  for (const { key, places, value } of derivedValues(profile, vault)) {
    if (value === "") vault.remove(key, places);
    else {
      vault.set(key, value, places);
      written.push(key);
    }
  }
  return written;
}
