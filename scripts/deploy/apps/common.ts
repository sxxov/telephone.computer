import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { BUILD_TIMEOUT_MS, type Command, type Runner } from "../backend/exec";
import { readSecretFile } from "../backend/secrets";
import { PLACE_FILES } from "../credentials/vault";
import type { Io } from "../prompt";
import type { Profile } from "../profile";

// What the Android and iOS builds share: the app's directory, its version and the build's number, the environment the
// build sees (only the environment's own app.env values, with every other public setting blanked so nothing leaks in
// from the owner's shell), the Go connector build, and where the finished files go.

export const APP_DIR = "packages/client/messenger";
const CONNECTOR_SCRIPT = `${APP_DIR}/modules/connector-runtime/scripts/build-mobile.sh`;

/** Every public build setting the app reads (.env.example); one this environment does not set is passed empty. */
const PUBLIC_KEYS = [
  "EXPO_PUBLIC_CONTROL_URL",
  "EXPO_PUBLIC_RELAY_URL",
  "EXPO_PUBLIC_SENTRY_DSN_MESSENGER",
  "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID",
  "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID",
  "EXPO_PUBLIC_STORE_SLOTS",
  "EXPO_PUBLIC_STORE_URL_IOS",
  "EXPO_PUBLIC_STORE_URL_ANDROID",
  "EXPO_PUBLIC_ENTERPRISE_CONTACT_EMAIL",
  "EXPO_PUBLIC_PILOT_GRANTS",
  "EXPO_PUBLIC_STAGING_PLAN_BYPASS",
  "EXPO_PUBLIC_APPLE_SIGN_IN",
  "TELEPHONE_GOOGLE_SERVICES_JSON",
];
/** An end-to-end build's sign-in shortcut: never in a deployed build (.env.example), whatever a file or shell holds. */
const NEVER = ["EXPO_PUBLIC_E2E_SIGN_IN", "EXPO_PUBLIC_E2E_SIGN_IN_URL"];

/** The first build number the deploy hands out counts minutes from here, so it only grows, on any Mac. */
const BUILD_EPOCH_MS = Date.UTC(2026, 0, 1);
const MINUTE_MS = 60_000;

/** A build number that is higher than any earlier one: whole minutes since 2026 (Google's ceiling lasts millennia). */
export const buildNumberAt = (now: Date) =>
  Math.max(1, Math.floor((now.getTime() - BUILD_EPOCH_MS) / MINUTE_MS));

/** The app's version (`version` in app.config.ts). */
function appVersion(repo: string): string {
  const text = readFileSync(join(repo, APP_DIR, "app.config.ts"), "utf8");
  const version = /\bversion: "(\d+\.\d+\.\d+)"/.exec(text)?.[1];
  if (version === undefined)
    throw new Error("app.config.ts has no version like 1.2.3");
  return version;
}

export type BuildSettings = {
  repo: string;
  secretsDir: string;
  profile: r<Profile>;
  /** Where the finished files go: `.build/deploy/<environment>/` (ignored by Git). */
  outDir: string;
  buildNumber: number;
  /** The Android SDK, NDK and JDK paths (tools.ts). */
  toolchain: r<Record<string, string>>;
};

export type BuildDeps = { io: r<Io>; x: Runner; settings: r<BuildSettings> };

/** The environment a build runs with: the app.env values, blanks for the rest, the build number and the toolchain. */
export function buildEnv(settings: r<BuildSettings>): Record<string, string> {
  const app = readSecretFile(join(settings.secretsDir, PLACE_FILES.app));
  return {
    ...Object.fromEntries(PUBLIC_KEYS.map((key) => [key, app[key] ?? ""])),
    ...Object.fromEntries(NEVER.map((key) => [key, ""])),
    TELEPHONE_BUILD_NUMBER: String(settings.buildNumber),
    ...settings.toolchain,
    // The connectors build from the module cache only, as the owner's APK script does.
    GOTOOLCHAIN: "local",
    GOPROXY: "off",
    GOFLAGS: "-mod=readonly",
    NODE_ENV: "production",
    // CocoaPods refuses a terminal that is not UTF-8.
    LANG: "en_US.UTF-8",
  };
}

/** The name of a finished file: `telephone-computer-<environment>-<version>-<build>.<extension>`. */
export const outputName = (
  settings: r<BuildSettings>,
  extension: string,
  suffix = "",
) =>
  `telephone-computer-${settings.profile.kind}-${appVersion(settings.repo)}-${settings.buildNumber}${suffix}.${extension}`;

/** Builds the Go connector runtime for one platform (the real connectors; no fake source). */
export const connectorBuild = (
  settings: r<BuildSettings>,
  platform: "android" | "ios",
): Command => ({
  effect: "local",
  argv: [CONNECTOR_SCRIPT, "--platform", platform, "--skip-tests"],
  env: buildEnv(settings),
  stream: true,
  timeoutMs: BUILD_TIMEOUT_MS,
});

/** `expo prebuild` for one platform, into a generated native project that is removed after the build. */
export const prebuild = (
  settings: r<BuildSettings>,
  platform: "android" | "ios",
): Command => ({
  effect: "local",
  argv: ["bunx", "expo", "prebuild", "--platform", platform, "--no-install"],
  cwd: APP_DIR,
  env: buildEnv(settings),
  stream: true,
  timeoutMs: BUILD_TIMEOUT_MS,
});

/** Removes a generated native project and Expo's cache, before a build and after it. */
export async function removeGenerated(
  d: r<BuildDeps>,
  platform: "android" | "ios",
) {
  await d.x.act(
    "local",
    `remove the generated ${APP_DIR}/${platform} and .expo`,
    () => {
      rmSync(join(d.settings.repo, APP_DIR, platform), {
        recursive: true,
        force: true,
      });
      rmSync(join(d.settings.repo, APP_DIR, ".expo"), {
        recursive: true,
        force: true,
      });
    },
  );
}
