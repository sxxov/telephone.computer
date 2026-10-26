import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { BUILD_TIMEOUT_MS, type Command } from "../backend/exec";
import { openVault } from "../credentials/vault";
import { choose, confirm, instructions, mark, text } from "../prompt";
import { today, type Profile } from "../profile";
import {
  APP_DIR,
  buildEnv,
  connectorBuild,
  outputName,
  prebuild,
  removeGenerated,
  type BuildDeps,
  type BuildSettings,
} from "./common";

// The Android build: an upload key the owner keeps (made here once, or an existing one), then the connector, the
// generated project and Gradle, signed with that key. Gradle takes the key through its injected signing properties, set
// in its environment so no password is ever an argument, and the result's certificate is checked against the key's.

const KEYSTORE_FILE = "android-upload.jks";
const ALIAS = "upload";
const PASSWORD = "ANDROID_UPLOAD_STORE_PASSWORD";
const ALIAS_KEY = "ANDROID_UPLOAD_KEY_ALIAS";
const KEYSTORE_PATH = "ANDROID_UPLOAD_KEYSTORE";
const PACKAGE = "computer.telephone.messenger";

type Signing = { keystore: string; alias: string; password: string };

/** The upload key's settings from signing.env, or undefined when there is none yet. */
function signingOf(secretsDir: string): Signing | undefined {
  const vault = openVault(secretsDir);
  const keystore = vault.get(KEYSTORE_PATH, ["signing"]);
  const password = vault.get(PASSWORD, ["signing"]);
  if (keystore === "" || password === "" || !existsSync(keystore))
    return undefined;
  return {
    keystore,
    alias: vault.get(ALIAS_KEY, ["signing"]) || ALIAS,
    password,
  };
}

/** `keytool -list -v` on the key: passwords come from the environment (`:env`), never an argument. */
const listKey = (signing: r<Signing>): Command => ({
  effect: "local",
  argv: [
    "keytool",
    "-list",
    "-v",
    "-keystore",
    signing.keystore,
    "-alias",
    signing.alias,
    "-storepass:env",
    PASSWORD,
  ],
  env: { [PASSWORD]: signing.password },
});

/** The SHA-1 and SHA-256 certificate fingerprints in keytool's or apksigner's output. */
function fingerprints(output: string): { sha1: string; sha256: string } {
  const find = (pattern: r<RegExp>) =>
    pattern.exec(output)?.[1]?.replace(/[: ]/g, "").toUpperCase() ?? "";
  return {
    sha1: find(/SHA-?1(?: digest)?:\s*([0-9A-Fa-f:]+)/),
    sha256: find(/SHA-?256(?: digest)?:\s*([0-9A-Fa-f:]+)/),
  };
}

const colons = (hex: string) => hex.match(/.{2}/g)?.join(":") ?? hex;

/** Makes a new upload key in the secrets directory, with a random password kept in signing.env. */
async function createKey(d: r<BuildDeps>): Promise<void> {
  const keystore = join(d.settings.secretsDir, KEYSTORE_FILE);
  const password = randomBytes(24).toString("base64url");
  await d.x.run({
    effect: "local",
    argv: [
      "keytool",
      "-genkeypair",
      "-keystore",
      keystore,
      "-storetype",
      "PKCS12",
      "-alias",
      ALIAS,
      "-keyalg",
      "RSA",
      "-keysize",
      "4096",
      "-validity",
      "10000",
      "-dname",
      "CN=telephone.computer, O=telephone.computer",
      "-storepass:env",
      PASSWORD,
      "-keypass:env",
      PASSWORD,
    ],
    env: { [PASSWORD]: password },
  });
  if (d.x.dryRun) return;
  const vault = openVault(d.settings.secretsDir);
  vault.set(KEYSTORE_PATH, keystore, ["signing"]);
  vault.set(PASSWORD, password, ["signing"]);
  vault.set(ALIAS_KEY, ALIAS, ["signing"]);
}

/** Takes an existing upload key the owner already uses with Google Play. */
async function useExistingKey(d: r<BuildDeps>): Promise<void> {
  const source = await text(d.io, "Path of the keystore (.jks or .keystore)", {
    problem: (path) => (existsSync(path) ? undefined : `no file at ${path}`),
    flag: "android-keystore",
  });
  const alias = await text(d.io, "Key alias", {
    fallback: ALIAS,
    flag: "android-key-alias",
  });
  // The password is a secret, so it never comes from a flag: the environment or the --keys-from file hold it.
  const supplied = d.io.auto?.supplied(PASSWORD);
  if (supplied !== undefined)
    d.io.print(mark.info(`${PASSWORD} given by ${supplied.where}`));
  const password =
    supplied?.value ??
    (await text(d.io, `Keystore password (or set ${PASSWORD})`, {
      hidden: true,
    }));
  const keystore = join(d.settings.secretsDir, KEYSTORE_FILE);
  mkdirSync(d.settings.secretsDir, { recursive: true, mode: 0o700 });
  copyFileSync(source, keystore);
  const vault = openVault(d.settings.secretsDir);
  vault.set(KEYSTORE_PATH, keystore, ["signing"]);
  vault.set(PASSWORD, password, ["signing"]);
  vault.set(ALIAS_KEY, alias, ["signing"]);
}

/**
 * Makes sure an upload key exists and the owner has registered its fingerprint with Google sign-in. Returns its
 * fingerprints, or undefined in a dry run that has no key yet.
 */
export async function ensureUploadKey(
  d: r<BuildDeps>,
  profile: wr<Profile>,
  now: Date,
) {
  if (signingOf(d.settings.secretsDir) === undefined) {
    d.io.print(
      mark.info(
        "Android apps are signed with an upload key that you keep. Google Play recognises your updates by it.",
      ),
    );
    const how = await choose(
      d.io,
      "Android upload key",
      [
        { value: "create", label: "Make a new one now (first time)" },
        {
          value: "existing",
          label: "I already have one for this app (a .jks file)",
        },
      ],
      "create",
      "android-key",
    );
    await (how === "create" ? createKey(d) : useExistingKey(d));
    d.io.print(
      mark.warn(
        `Back up ${join(d.settings.secretsDir, KEYSTORE_FILE)} and its password (in signing.env) in your password manager. Without them Google Play refuses your updates until an upload key reset (days).`,
      ),
    );
  }
  const signing = signingOf(d.settings.secretsDir);
  if (signing === undefined) return undefined;
  const prints = fingerprints((await d.x.run(listKey(signing))) ?? "");
  d.io.print(mark.ok(`upload key SHA-1 ${colons(prints.sha1)}`));
  const confirmed = `GOOGLE_ANDROID_CLIENT_${prints.sha1}`;
  if (profile.confirmed[confirmed] === undefined) {
    instructions(d.io, "Let this key sign in with Google", [
      "Open https://console.cloud.google.com/auth/clients in the Firebase project.",
      `Create client > Android > package name ${PACKAGE} > SHA-1 certificate fingerprint ${colons(prints.sha1)} > Create.`,
      "For Google Play installs, add another Android client with the App signing key's SHA-1 (Play Console > Test and release > App integrity > App signing).",
    ]);
    if (
      await confirm(
        d.io,
        "Is the Android client created?",
        false,
        "android-client-created",
      )
    ) {
      const w = profile.confirmed as wr.unsafe<typeof profile.confirmed>;
      w[confirmed] = today(now);
    } else d.io.print(mark.warn("Google sign-in fails on Android until it is"));
  }
  return prints;
}

/** Gradle's tasks and outputs for what the profile asks for. */
function outputs(profile: r<Profile>) {
  const apk = profile.android === "apk" || profile.android === "both";
  const aab = profile.android === "aab" || profile.android === "both";
  return [
    ...(aab
      ? [
          {
            task: ":app:bundleRelease",
            file: "bundle/release/app-release.aab",
            extension: "aab",
          },
        ]
      : []),
    ...(apk
      ? [
          {
            task: ":app:assembleRelease",
            file: "apk/release/app-release.apk",
            extension: "apk",
          },
        ]
      : []),
  ];
}

/** Gradle, signing with the upload key through the injected signing properties in its environment. */
function gradleBuild(settings: r<BuildSettings>, signing: r<Signing>): Command {
  const injected = "ORG_GRADLE_PROJECT_android.injected.signing";
  return {
    effect: "local",
    argv: [
      "./gradlew",
      ...outputs(settings.profile).map((o) => o.task),
      "--no-daemon",
      "--console=plain",
    ],
    cwd: `${APP_DIR}/android`,
    env: {
      ...buildEnv(settings),
      [`${injected}.store.file`]: signing.keystore,
      [`${injected}.store.password`]: signing.password,
      [`${injected}.key.alias`]: signing.alias,
      [`${injected}.key.password`]: signing.password,
    },
    stream: true,
    timeoutMs: BUILD_TIMEOUT_MS,
  };
}

/** The certificate a built file is signed with: apksigner for an APK, keytool for an AAB (a signed jar). */
function signerOf(settings: r<BuildSettings>, file: string): Command {
  if (file.endsWith(".aab"))
    return {
      effect: "local",
      argv: ["keytool", "-printcert", "-jarfile", file],
    };
  const tools = join(settings.toolchain.ANDROID_HOME ?? "", "build-tools");
  const newest = existsSync(tools)
    ? (readdirSync(tools).sort().pop() ?? "")
    : "";
  return {
    effect: "local",
    argv: [join(tools, newest, "apksigner"), "verify", "--print-certs", file],
  };
}

/** Builds the APK and/or AAB into the output directory; returns the files made. */
export async function buildAndroid(d: r<BuildDeps>): Promise<string[]> {
  const signing = signingOf(d.settings.secretsDir);
  if (signing === undefined && !d.x.dryRun)
    throw new Error("no Android upload key: run the signing step first");
  const key = signing ?? { keystore: "<keystore>", alias: ALIAS, password: "" };
  const expected = d.x.dryRun
    ? undefined
    : fingerprints((await d.x.run(listKey(key))) ?? "");
  await removeGenerated(d, "android");
  try {
    await d.x.run(connectorBuild(d.settings, "android"));
    await d.x.run(prebuild(d.settings, "android"));
    await d.x.run(gradleBuild(d.settings, key));
    const made: string[] = [];
    for (const output of outputs(d.settings.profile)) {
      const target = join(
        d.settings.outDir,
        outputName(d.settings, output.extension),
      );
      await d.x.act(
        "local",
        `copy the ${output.extension.toUpperCase()} to ${target}`,
        () => {
          mkdirSync(d.settings.outDir, { recursive: true });
          copyFileSync(
            join(
              d.settings.repo,
              APP_DIR,
              "android/app/build/outputs",
              output.file,
            ),
            target,
          );
        },
      );
      const signer = fingerprints(
        (await d.x.run(signerOf(d.settings, target))) ?? "",
      );
      if (expected !== undefined && signer.sha256 !== expected.sha256)
        throw new Error(
          `${target} is not signed with the upload key (Gradle ignored the signing settings); do not upload it`,
        );
      made.push(target);
    }
    return made;
  } finally {
    await removeGenerated(d, "android");
  }
}
