import { type } from "arktype";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  PRODUCTION,
  STAGING,
  flyOrigin,
  type Environment,
  type EnvironmentKind,
} from "./backend/names";

// What the owner chose for an environment: cloud names, region, domains, how the apps are signed and which optional
// features are on. It holds no secret, but it lives beside the environment's secrets in `.secrets/<environment>/`
// (ignored by Git, owner-only), so a second run starts from the first run's answers.

/** How the iOS app is signed: the paid Apple Developer Program, a free Apple account through SideStore, or not built. */
type IosSigning = "paid" | "free" | "skip";
/** What the Android build produces: an APK to install directly, an AAB for Google Play, both, or nothing. */
type AndroidOutput = "apk" | "aab" | "both" | "skip";
/** Who the builds are for: only the owner's own devices, or testers and the public (the licensing gate applies). */
type Audience = "own" | "others";

const Names = { api: "string", relay: "string", workers: "string" } as const;

const ProfileShape = type({
  version: "1",
  kind: "'staging' | 'production'",
  flyOrg: "string",
  tursoOrg: "string",
  tursoGroup: "string",
  region: "string",
  apps: Names,
  databases: { control: "string", relay: "string" },
  /** The owner's own domains for the API and the relay; empty keeps the fly.dev names. */
  domains: { api: "string", relay: "string" },
  ios: "'paid' | 'free' | 'skip'",
  android: "'apk' | 'aab' | 'both' | 'skip'",
  audience: "'own' | 'others'",
  features: {
    email: "boolean",
    storeBilling: "boolean",
    iosPush: "boolean",
  },
  /** How many store slots exist in the store consoles (deploy/stores.md), 0 when billing is off. */
  storeSlots: "0 <= number.integer <= 5",
  /** When each credential was last confirmed as still the right one, by key (ISO dates). */
  confirmed: "Record<string, string>",
});
export type Profile = typeof ProfileShape.infer;

export const PROFILE_FILE = "profile.json";
export const secretsDirOf = (repo: string, kind: EnvironmentKind) =>
  join(repo, ".secrets", kind);

/** A fresh profile: the names deploy/fly and deploy/staging use, and the cheapest choices. */
function defaultProfile(kind: EnvironmentKind): Profile {
  const env = kind === "staging" ? STAGING : PRODUCTION;
  return {
    version: 1,
    kind,
    flyOrg: "",
    tursoOrg: "",
    tursoGroup: env.tursoGroup,
    region: env.region,
    apps: { ...env.apps },
    databases: { ...env.databases },
    domains: { api: "", relay: "" },
    // The Apple Developer Program is postponed until publication (C112), so a free account is the default.
    ios: "free",
    android: kind === "staging" ? "apk" : "both",
    audience: "own",
    features: { email: false, storeBilling: false, iosPush: false },
    storeSlots: 0,
    confirmed: {},
  };
}

/** The saved profile, or the default when there is none. A file that does not parse is an error, never ignored. */
export function loadProfile(
  secretsDir: string,
  kind: EnvironmentKind,
): Profile {
  const path = join(secretsDir, PROFILE_FILE);
  if (!existsSync(path)) return defaultProfile(kind);
  const parsed = ProfileShape(
    JSON.parse(readFileSync(path, "utf8")) as unknown,
  );
  if (parsed instanceof type.errors)
    throw new Error(`${path} is not a deploy profile: ${parsed.summary}`);
  if (parsed.kind !== kind)
    throw new Error(`${path} is a ${parsed.kind} profile, not ${kind}`);
  return parsed;
}

/** Writes the profile owner-only (0600) in an owner-only directory. */
export function saveProfile(secretsDir: string, profile: r<Profile>) {
  const path = join(secretsDir, PROFILE_FILE);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  chmodSync(dirname(path), 0o700);
  writeFileSync(path, `${JSON.stringify(profile, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** The public origin of an app: the owner's own domain when set, else its fly.dev name. */
const origin = (domain: string, app: string) =>
  domain === "" ? flyOrigin(app) : `https://${domain}`;

/** The environment the backend deploy runs against. */
export function environmentOf(profile: r<Profile>): Environment {
  return {
    kind: profile.kind,
    apps: { ...profile.apps },
    databases: { ...profile.databases },
    tursoGroup: profile.tursoGroup,
    region: profile.region,
    origins: {
      api: origin(profile.domains.api, profile.apps.api),
      relay: origin(profile.domains.relay, profile.apps.relay),
    },
  };
}

/** Today, as profile dates are kept. */
export const today = (now: Date) => now.toISOString().slice(0, 10);
