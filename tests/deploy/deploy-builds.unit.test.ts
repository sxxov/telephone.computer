import { parseStoreProducts } from "@server/api/billing/products";
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildAndroid } from "../../scripts/deploy/apps/android";
import {
  buildEnv,
  buildNumberAt,
  type BuildSettings,
} from "../../scripts/deploy/apps/common";
import { buildIos } from "../../scripts/deploy/apps/ios";
import { createRunner, type Command } from "../../scripts/deploy/backend/exec";
import { STAGING } from "../../scripts/deploy/backend/names";
import { openVault } from "../../scripts/deploy/credentials/vault";
import { writeDerived } from "../../scripts/deploy/derived";
import type { Profile } from "../../scripts/deploy/profile";
import { freshProfile, scriptedIo } from "../support/deploy-cli";
import { makeTempDir } from "../support/tmp";

// What `npm run deploy` derives and builds: the values that follow from the owner's choices, and the exact commands of
// the Android and iOS builds, run against a fake toolchain that records them.

const SHA256 = "AB".repeat(32);
const SHA1 = "CD".repeat(20);
const KEYTOOL = `Alias name: upload\nCertificate fingerprints:\n\t SHA1: ${SHA1.match(/../g)?.join(":")}\n\t SHA256: ${SHA256.match(/../g)?.join(":")}\n`;
const APKSIGNER = (sha256: string) =>
  `Signer #1 certificate DN: CN=telephone.computer\nSigner #1 certificate SHA-256 digest: ${sha256.toLowerCase()}\nSigner #1 certificate SHA-1 digest: ${SHA1.toLowerCase()}\n`;

/** The values `writeDerived` keeps for a profile, by key, read back from the environment's files. */
async function derived(profile: r<Profile>) {
  const dir = await makeTempDir("deploy-derived-");
  const vault = openVault(dir);
  vault.set(
    "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID",
    "1-web.apps.googleusercontent.com",
    ["app"],
  );
  vault.set(
    "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID",
    "1-ios.apps.googleusercontent.com",
    ["app"],
  );
  writeDerived(profile, vault);
  return (key: string) => vault.get(key, ["api", "relay", "app"]);
}

const billing = { email: false, storeBilling: true, iosPush: false };

describe("derived values", () => {
  test("the store products are the slots' products in each store sold through, as the API reads them", async () => {
    const both = await derived({
      ...freshProfile("production"),
      ios: "paid",
      android: "both",
      features: billing,
      storeSlots: 2,
    });
    const products = parseStoreProducts(both("STORE_PRODUCTS"));
    expect(products?.appStore.get("space2.team")).toEqual({
      plan: "team",
      slot: 2,
    });
    expect(products?.googlePlay.get("space1")?.get("company")).toEqual({
      plan: "company",
      slot: 1,
    });
    expect(products?.appStore.size).toBe(6);
    const playOnly = await derived({
      ...freshProfile("production"),
      ios: "free",
      android: "aab",
      features: billing,
      storeSlots: 1,
    });
    expect(parseStoreProducts(playOnly("STORE_PRODUCTS"))?.appStore.size).toBe(
      0,
    );
    expect(playOnly("APP_STORE_BUNDLE_ID")).toBe("");
    expect(playOnly("PLAY_PACKAGE_NAME")).toBe("computer.telephone.messenger");
  });

  test("a free Apple account build has no Sign in with Apple, and Spaces use pilot grants without the stores", async () => {
    const free = await derived({ ...freshProfile("staging"), tursoOrg: "o" });
    expect(free("EXPO_PUBLIC_APPLE_SIGN_IN")).toBe("0");
    expect(free("APPLE_CLIENT_IDS")).toBe("");
    expect(free("EXPO_PUBLIC_PILOT_GRANTS")).toBe("1");
    // Staging builds ask the API about the staging plan bypass (C150); production builds never do.
    expect(free("EXPO_PUBLIC_STAGING_PLAN_BYPASS")).toBe("1");
    expect(free("GOOGLE_CLIENT_IDS")).toBe(
      "1-web.apps.googleusercontent.com,1-ios.apps.googleusercontent.com",
    );
    expect(free("EXPO_PUBLIC_CONTROL_URL")).toBe(STAGING.origins.api);
    expect(free("TURSO_ORGANIZATION")).toBe("o");
    const paid = await derived({
      ...freshProfile("production"),
      ios: "paid",
      android: "both",
      domains: { api: "api.example.com", relay: "push.example.com" },
      features: billing,
      storeSlots: 1,
    });
    expect(paid("EXPO_PUBLIC_APPLE_SIGN_IN")).toBe("");
    expect(paid("APPLE_CLIENT_IDS")).toBe("computer.telephone.messenger");
    expect(paid("EXPO_PUBLIC_PILOT_GRANTS")).toBe("");
    expect(paid("EXPO_PUBLIC_STAGING_PLAN_BYPASS")).toBe("");
    expect(paid("EXPO_PUBLIC_STORE_SLOTS")).toBe("1");
    expect(paid("EXPO_PUBLIC_CONTROL_URL")).toBe("https://api.example.com");
    expect(paid("PLAY_PUBSUB_AUDIENCE")).toBe(
      "https://api.example.com/webhooks/google-play",
    );
  });
});

test("build numbers only grow, from 1, and stay under Google Play's ceiling for centuries", () => {
  expect(buildNumberAt(new Date("2025-06-01T00:00:00Z"))).toBe(1);
  const now = buildNumberAt(new Date("2026-10-23T00:00:00Z"));
  expect(buildNumberAt(new Date("2026-10-23T00:01:00Z"))).toBe(now + 1);
  expect(buildNumberAt(new Date("2999-01-01T00:00:00Z"))).toBeLessThan(
    2_100_000_000,
  );
});

/** A repository with the app's config, a secrets directory and a fake toolchain that records every command. */
async function buildSpace(profile: r<Partial<Profile>>, signer = SHA256) {
  const repo = await makeTempDir("deploy-builds-");
  const app = join(repo, "packages/client/messenger");
  mkdirSync(app, { recursive: true });
  writeFileSync(
    join(app, "app.config.ts"),
    'const config = { version: "0.1.0" };\n',
  );
  const secretsDir = join(repo, ".secrets/staging");
  const vault = openVault(secretsDir);
  vault.set("EXPO_PUBLIC_CONTROL_URL", STAGING.origins.api, ["app"]);
  vault.set("EXPO_PUBLIC_E2E_SIGN_IN", "1", ["app"]);
  vault.set("ANDROID_UPLOAD_KEYSTORE", join(secretsDir, "app.env"), [
    "signing",
  ]);
  vault.set("ANDROID_UPLOAD_STORE_PASSWORD", "keystore-password-123", [
    "signing",
  ]);
  for (const [key, value] of Object.entries({
    APPLE_TEAM_ID: "ABCDE12345",
    ASC_API_KEY_ID: "KEY1234567",
    ASC_API_ISSUER_ID: "69a6de7e-0000-0000-0000-000000000000",
    ASC_API_KEY_PATH: "/keys/asc.p8",
  }))
    vault.set(key, value, ["signing"]);
  const ran: { argv: string[]; cwd: string; env: Record<string, string> }[] =
    [];
  const exported: string[] = [];
  const touch = (path: string) => (
    mkdirSync(dirname(path), { recursive: true }),
    writeFileSync(path, "built")
  );
  const spawn = (command: r<Command>, cwd: string) => {
    ran.push({ argv: [...command.argv], cwd, env: { ...command.env } });
    const line = command.argv.join(" ");
    const plist = command.argv.indexOf("-exportOptionsPlist");
    if (plist >= 0)
      exported.push(readFileSync(command.argv[plist + 1] ?? "", "utf8"));
    if (line.startsWith("./gradlew")) {
      touch(
        join(app, "android/app/build/outputs/bundle/release/app-release.aab"),
      );
      touch(join(app, "android/app/build/outputs/apk/release/app-release.apk"));
    }
    const stdout = line.startsWith("keytool -list")
      ? KEYTOOL
      : line.includes("apksigner") || line.startsWith("keytool -printcert")
        ? APKSIGNER(signer)
        : "";
    return Promise.resolve({ exitCode: 0, stdout, stderr: "" });
  };
  const settings: BuildSettings = {
    repo,
    secretsDir,
    profile: { ...freshProfile("staging"), ...profile },
    outDir: join(repo, ".build/deploy/staging"),
    buildNumber: 425_000,
    toolchain: {
      ANDROID_HOME: join(repo, "sdk"),
      ANDROID_NDK_HOME: join(repo, "ndk"),
      JAVA_HOME: "/jdk",
    },
  };
  const x = createRunner({
    env: STAGING,
    dryRun: false,
    repo,
    spawn,
    print: () => undefined,
    secrets: () => [],
  });
  return {
    repo,
    settings,
    ran,
    exported,
    deps: { io: scriptedIo([]).io, x, settings },
  };
}

describe("the Android build", () => {
  test("signs with the upload key through Gradle's environment, never an argument, and checks the result", async () => {
    const space = await buildSpace({ android: "both" });
    const made = await buildAndroid(space.deps);
    expect(made.map((file) => file.split("/").pop())).toEqual([
      "telephone-computer-staging-0.1.0-425000.aab",
      "telephone-computer-staging-0.1.0-425000.apk",
    ]);
    const gradle = space.ran.find((entry) => entry.argv[0] === "./gradlew");
    expect(gradle?.argv).toEqual([
      "./gradlew",
      ":app:bundleRelease",
      ":app:assembleRelease",
      "--no-daemon",
      "--console=plain",
    ]);
    expect(
      gradle?.env["ORG_GRADLE_PROJECT_android.injected.signing.store.password"],
    ).toBe("keystore-password-123");
    for (const entry of space.ran)
      expect(entry.argv.join(" ")).not.toContain("keystore-password-123");
    // The build sees only this environment's settings: a shortcut a release must never carry is blanked.
    expect(gradle?.env.EXPO_PUBLIC_E2E_SIGN_IN).toBe("");
    expect(gradle?.env.EXPO_PUBLIC_CONTROL_URL).toBe(STAGING.origins.api);
    expect(buildEnv(space.settings).TELEPHONE_BUILD_NUMBER).toBe("425000");
    expect(space.ran.map((entry) => entry.argv[0])).toEqual([
      "keytool",
      "packages/client/messenger/modules/connector-runtime/scripts/build-mobile.sh",
      "bunx",
      "./gradlew",
      "keytool",
      expect.stringContaining("apksigner"),
    ]);
  });

  test("refuses a build Gradle signed with another key", async () => {
    const space = await buildSpace({ android: "apk" }, "EF".repeat(32));
    await expect(buildAndroid(space.deps)).rejects.toThrow(
      "is not signed with the upload key",
    );
  });

  test("an APK alone is one Gradle task, for every phone ABI the connector is built for", async () => {
    const space = await buildSpace({ android: "apk" });
    expect(await buildAndroid(space.deps)).toHaveLength(1);
    expect(
      space.ran.find((entry) => entry.argv[0] === "./gradlew")?.argv,
    ).toEqual([
      "./gradlew",
      ":app:assembleRelease",
      "--no-daemon",
      "--console=plain",
    ]);
  });
});

describe("the iOS build", () => {
  test("a free Apple account build is unsigned, packed as an .ipa inside a .zip for AirDrop", async () => {
    const space = await buildSpace({ ios: "free" });
    const made = await buildIos(space.deps, false);
    expect(made.map((file) => file.split("/").pop())).toEqual([
      "telephone-computer-staging-0.1.0-425000-sidestore.zip",
    ]);
    const archive = space.ran.find((entry) => entry.argv.includes("archive"));
    expect(archive?.argv).toEqual(
      expect.arrayContaining([
        "CODE_SIGNING_ALLOWED=NO",
        "-destination",
        "generic/platform=iOS",
      ]),
    );
    expect(archive?.argv.join(" ")).not.toContain("DEVELOPMENT_TEAM");
    expect(archive?.env.EXPO_PUBLIC_APPLE_SIGN_IN).toBe("");
    const adHoc = space.ran.find((entry) => entry.argv[0] === "codesign");
    expect(adHoc?.argv.slice(0, 5)).toEqual([
      "codesign",
      "--force",
      "--deep",
      "--sign",
      "-",
    ]);
    const zips = space.ran
      .filter((entry) => entry.argv[0] === "zip")
      .map((entry) => entry.argv.slice(0, 2).join(" "));
    expect(zips).toEqual(["zip -qry", "zip -qj"]);
  });

  test("a paid account build signs for the team with the API key and exports or uploads", async () => {
    const space = await buildSpace({ ios: "paid" });
    expect(await buildIos(space.deps, true)).toEqual([]);
    const archive = space.ran.find((entry) => entry.argv.includes("archive"));
    expect(archive?.argv).toEqual(
      expect.arrayContaining([
        "-allowProvisioningUpdates",
        "-authenticationKeyID",
        "KEY1234567",
        "DEVELOPMENT_TEAM=ABCDE12345",
      ]),
    );
    expect(
      space.ran.some((entry) => entry.argv.includes("-exportArchive")),
    ).toBe(true);
    expect(space.exported[0]).toContain(
      "<key>method</key><string>app-store-connect</string>",
    );
    expect(space.exported[0]).toContain(
      "<key>destination</key><string>upload</string>",
    );
    expect(space.exported[0]).toContain(
      "<key>teamID</key><string>ABCDE12345</string>",
    );
    const kept = await buildSpace({ ios: "paid" });
    expect(
      (await buildIos(kept.deps, false)).map((file) => file.split("/").pop()),
    ).toEqual(["telephone-computer-staging-0.1.0-425000.ipa"]);
    expect(kept.exported[0]).toContain(
      "<key>destination</key><string>export</string>",
    );
  });
});
