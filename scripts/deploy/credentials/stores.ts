import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnvFile } from "../../owner-run/stack-env";
import { p8Problem } from "./apple";
import { describeServiceAccount, serviceAccountProblem } from "./google";
import type { Credential, Need } from "./types";
import type { Profile } from "../profile";

// Store billing (C129, C134) and the app's own optional settings. The store consoles are set up by hand first, with the
// runbook in deploy/stores.md; these are the values that runbook ends with.

const appStore = (profile: r<Profile>): boolean =>
  profile.features.storeBilling && profile.ios === "paid";
const googlePlay = (profile: r<Profile>): boolean =>
  profile.features.storeBilling &&
  (profile.android === "aab" || profile.android === "both");

const when =
  (test: (profile: r<Profile>) => boolean, need: Need) =>
  (profile: r<Profile>): Need =>
    test(profile) ? need : "unused";

const HTTPS = /^https:\/\/[^\s]+$/;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export const STORE_CREDENTIALS: readonly Credential[] = [
  {
    key: "APP_STORE_API_KEY_ID",
    places: ["api"],
    title: "App Store In-App Purchase key id",
    why: "The API asks Apple for a subscription's current status with this key. Without it the API trusts the signed purchase alone.",
    need: when(appStore, "optional"),
    input: "text",
    guide: () => [
      "Follow deploy/stores.md section 2.9: App Store Connect > Users and Access > Integrations > In-App Purchase > Generate In-App Purchase Key.",
      "Download the .p8 at once (one download). Type the Key ID here, then give the file and the Issuer ID.",
    ],
    problem: (value) =>
      /^[A-Z0-9]{10}$/.test(value)
        ? undefined
        : "ten capital letters and digits",
    describe: (value) => `key ${value}`,
  },
  {
    key: "APP_STORE_API_KEY",
    places: ["api"],
    title: "App Store In-App Purchase key file (.p8)",
    why: "The private half of the In-App Purchase key.",
    need: when(appStore, "optional"),
    input: "p8",
    guide: () => [
      "Drag the SubscriptionKey_<id>.p8 file here and press Enter.",
    ],
    problem: p8Problem,
    describe: () => "an In-App Purchase .p8 key",
  },
  {
    key: "APP_STORE_API_ISSUER_ID",
    places: ["api"],
    title: "App Store issuer id",
    why: "Shown on the same Integrations page as the key.",
    need: when(appStore, "optional"),
    input: "text",
    guide: () => ["Integrations page, above the keys: Issuer ID (a UUID)."],
    problem: (value) => (/^[0-9a-f-]{36}$/i.test(value) ? undefined : "a UUID"),
    describe: (value) => `issuer ${value.slice(0, 8)}…`,
  },
  {
    key: "PLAY_SERVICE_ACCOUNT",
    places: ["api"],
    title: "Google Play billing service account key",
    why: "The API reads each Play purchase and cancels the subscriptions of deleted accounts with it. Required for Play billing.",
    need: when(googlePlay, "required"),
    input: "json",
    guide: () => [
      "Follow deploy/stores.md section 3.4: enable the Google Play Android Developer API, create the service account play-billing, add a JSON key, and invite its email in Play Console > Users and permissions with View financial data and Manage orders and subscriptions.",
      "Drag the downloaded .json key here and press Enter.",
    ],
    problem: serviceAccountProblem,
    describe: describeServiceAccount,
  },
  {
    key: "PLAY_PUBSUB_SERVICE_ACCOUNT",
    places: ["api"],
    title: "Play notifications push service account (email)",
    why: "Play's real-time notifications reach the API through Pub/Sub as this account; others are refused. Without it the API learns of changes at the next purchase or sweep.",
    need: when(googlePlay, "optional"),
    input: "text",
    guide: (profile) => [
      "Follow deploy/stores.md section 3.5 (topic play-rtdn, service account play-rtdn-push, a push subscription).",
      `The subscription's endpoint and audience are the API's ${profile.domains.api === "" ? `https://${profile.apps.api}.fly.dev` : `https://${profile.domains.api}`}/webhooks/google-play.`,
      "Type the push service account's email, like play-rtdn-push@<project>.iam.gserviceaccount.com.",
    ],
    problem: (value) =>
      /^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(value)
        ? undefined
        : "a service account email ending in .iam.gserviceaccount.com",
    describe: (value) => value,
  },
  {
    key: "EXPO_PUBLIC_SENTRY_DSN_MESSENGER",
    places: ["app"],
    title: "Sentry DSN for the app (crash reports)",
    why: "Scrubbed error reports from the app (C111). A DSN only submits events, so it is not a secret. Empty turns it off.",
    need: () => "optional",
    input: "text",
    guide: () => [
      "Sentry > the messenger project > Settings > Client Keys (DSN). The value in .env.example is the project's.",
    ],
    problem: (value) =>
      /^https:\/\/[0-9a-f]+@[^\s/]+\/\d+$/.test(value)
        ? undefined
        : "a Sentry DSN URL",
    describe: (value) => `project ${value.split("/").pop() ?? ""}`,
    found: (context) => {
      const value =
        parseEnvFile(readFileSync(join(context.repo, ".env.example"), "utf8"))
          .EXPO_PUBLIC_SENTRY_DSN_MESSENGER ?? "";
      return value === "" ? undefined : { value, where: ".env.example" };
    },
  },
  {
    key: "EXPO_PUBLIC_STORE_URL_IOS",
    places: ["app"],
    title: "App Store page address",
    why: "The Update screen's button opens it. Empty until the app is listed.",
    need: when((profile) => profile.ios === "paid", "optional"),
    input: "text",
    guide: () => ["The https://apps.apple.com/… address of the app's listing."],
    problem: (value) => (HTTPS.test(value) ? undefined : "an https address"),
    describe: (value) => value,
  },
  {
    key: "EXPO_PUBLIC_STORE_URL_ANDROID",
    places: ["app"],
    title: "Play Store page address",
    why: "The Update screen's button opens it. Empty until the app is listed.",
    need: when(googlePlay, "optional"),
    input: "text",
    guide: () => [
      "https://play.google.com/store/apps/details?id=computer.telephone.messenger once the listing is live.",
    ],
    problem: (value) => (HTTPS.test(value) ? undefined : "an https address"),
    describe: (value) => value,
  },
  {
    key: "EXPO_PUBLIC_ENTERPRISE_CONTACT_EMAIL",
    places: ["app"],
    title: "Enterprise contact address",
    why: "Where Contact us on the Plans screens writes to. The built-in address is a placeholder.",
    need: (profile) => (profile.kind === "production" ? "optional" : "unused"),
    input: "text",
    guide: () => ["An address you read for sales enquiries."],
    problem: (value) => (EMAIL.test(value) ? undefined : "an email address"),
    describe: (value) => value,
  },
];
