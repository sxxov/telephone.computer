import { createPrivateKey } from "node:crypto";
import { p8Pem } from "./vault";
import type { Credential, Need } from "./types";
import type { Profile } from "../profile";

// Apple, for a paid Apple Developer Program account only (C112 postpones it until publication): the team, the App
// Store Connect API key Xcode signs and uploads with, and the APNs key for iOS push. A free Apple account needs none of
// these: SideStore signs the app on the phone with the owner's Apple ID.

const TEN = /^[A-Z0-9]{10}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const paid = (profile: r<Profile>): Need =>
  profile.ios === "paid" ? "required" : "unused";
const push = (profile: r<Profile>): Need =>
  profile.ios === "paid" && profile.features.iosPush ? "required" : "unused";

/** Why the text is not an Apple `.p8` key, or undefined when it is one. */
export function p8Problem(body: string): string | undefined {
  try {
    const key = createPrivateKey(p8Pem(body));
    return key.asymmetricKeyType === "ec"
      ? undefined
      : "an Apple key is an EC key in a .p8 file";
  } catch (error) {
    if (error instanceof Error) return "not an Apple .p8 key file";
    throw error;
  }
}

const tenProblem = (what: string) => (value: string) =>
  TEN.test(value) ? undefined : `${what} is ten capital letters and digits`;

export const APPLE_CREDENTIALS: readonly Credential[] = [
  {
    key: "APPLE_TEAM_ID",
    places: ["signing"],
    title: "Apple Developer Team ID",
    why: "Xcode signs the iOS app for this team.",
    need: paid,
    input: "text",
    guide: () => [
      "Open https://developer.apple.com/account and sign in with the Apple Account that holds the membership.",
      "Membership details > Team ID (ten letters and digits).",
    ],
    problem: tenProblem("a Team ID"),
    describe: (value) => `team ${value}`,
  },
  {
    key: "ASC_API_KEY_ID",
    places: ["signing"],
    title: "App Store Connect API key id (team key)",
    why: "With this key Xcode makes the signing certificate and profiles itself and uploads the build, with no Apple ID sign-in in Xcode.",
    need: paid,
    input: "text",
    guide: () => [
      "Open https://appstoreconnect.apple.com/access/integrations/api (Users and Access > Integrations > App Store Connect API).",
      "Team Keys > Generate API Key (the Account Holder may need to request access first).",
      "Name telephone-computer-deploy, Access Admin (Xcode needs it to create certificates), Generate.",
      "Download the .p8 file now: Apple allows one download. The next two questions ask for the Key ID shown on that row and the file.",
    ],
    problem: tenProblem("a Key ID"),
    describe: (value) => `key ${value}`,
  },
  {
    key: "ASC_API_KEY_PATH",
    places: ["signing"],
    title: "App Store Connect API key file (.p8)",
    why: "The private half of the key above. It is copied into .secrets/ and handed to Xcode by path.",
    need: paid,
    input: "copy",
    fileName: "asc-api-key.p8",
    guide: () => [
      "Drag the AuthKey_<id>.p8 file you downloaded into this window (or type its path) and press Enter.",
    ],
    problem: (text) =>
      p8Problem(text.replace(/-----[^-]+-----/g, "").replace(/\s/g, "")),
    describe: () => "an App Store Connect .p8 key",
  },
  {
    key: "ASC_API_ISSUER_ID",
    places: ["signing"],
    title: "App Store Connect API issuer id",
    why: "Names your team to Apple when Xcode uses the key.",
    need: paid,
    input: "text",
    guide: () => [
      "On the same page, above the keys: Issuer ID (a UUID like 69a6de7e-…).",
    ],
    problem: (value) => (UUID.test(value) ? undefined : "a UUID"),
    describe: (value) => `issuer ${value.slice(0, 8)}…`,
  },
  {
    key: "APNS_KEY_ID",
    places: ["relay"],
    title: "APNs key id (iOS push)",
    why: "The relay signs iOS pushes with this key. The iOS app does not ask for push yet (plan064 M0b/M4c); setting it now readies the relay.",
    need: push,
    input: "text",
    guide: () => [
      "Open https://developer.apple.com/account/resources/authkeys/list and press +.",
      "Name telephone-computer-push; tick Apple Push Notifications service (APNs); Configure: Environment Sandbox & Production; Save, Continue, Register.",
      "Download the .p8 (one download only). Type the Key ID shown, then give the file.",
    ],
    problem: tenProblem("a Key ID"),
    describe: (value) => `key ${value}`,
  },
  {
    key: "APNS_PRIVATE_KEY",
    places: ["relay"],
    title: "APNs key file (.p8)",
    why: "The private half of the APNs key, kept as its base64 body on one line.",
    need: push,
    input: "p8",
    guide: () => [
      "Drag the AuthKey_<id>.p8 file into this window (or type its path) and press Enter.",
    ],
    problem: p8Problem,
    describe: () => "an APNs .p8 key",
  },
];
