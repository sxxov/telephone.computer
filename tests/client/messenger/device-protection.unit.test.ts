import { expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { keychainStore } from "../../../packages/client/messenger/src/auth/keychain";
import { createSessionCookies } from "../../../packages/client/messenger/src/auth/session";
import { passcodeNotice } from "../../../packages/client/messenger/src/features/security/notice";
import { makeTempDir } from "../../support/tmp";

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);

// The config plugins the app uses, from the app's own Expo install.
type ExpoConfig = Record<string, unknown> & { plugins?: unknown[] };
type ConfigPlugins = {
  compileModsAsync(
    config: r<ExpoConfig>,
    props: r<{
      projectRoot: string;
      platforms: string[];
      assertMissingModProviders: boolean;
    }>,
  ): Promise<ExpoConfig>;
};
const configPlugins = (await import(
  Bun.resolveSync("expo/config-plugins", messenger)
)) as ConfigPlugins;

const MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:name=".MainApplication" android:allowBackup="true" />
</manifest>
`;

/** The app's configured backup plugin, run through Expo's mod compiler. */
async function prebuildAndroid(project: string) {
  const config = (await import(join(messenger, "app.config.ts"))) as {
    default: ExpoConfig;
  };
  const entry = config.default.plugins?.find(
    (plugin: unknown) =>
      typeof plugin === "string" && plugin.includes("no-backup"),
  );
  if (typeof entry !== "string")
    throw new Error("Backup plugin not configured");
  const plugin = (await import(join(messenger, entry))) as {
    default: (config: r<ExpoConfig>) => ExpoConfig;
  };
  const main = join(project, "android/app/src/main");
  await mkdir(join(main, "res"), { recursive: true });
  await writeFile(join(main, "AndroidManifest.xml"), MANIFEST);
  const applied = plugin.default({
    name: "telephone.computer",
    slug: "telephone-computer",
    android: { package: "computer.telephone.messenger" },
  });
  await configPlugins.compileModsAsync(applied, {
    projectRoot: project,
    platforms: ["android"],
    assertMissingModProviders: false,
  });
  return {
    config: applied,
    manifest: await readFile(join(main, "AndroidManifest.xml"), "utf8"),
    rules: await readFile(
      join(main, "res/xml/data_extraction_rules.xml"),
      "utf8",
    ),
  };
}

test("the Android config plugin turns backup off and excludes every domain from cloud backup and device transfer", async () => {
  const project = await makeTempDir("telephone-computer-backup-");
  try {
    const { config, manifest, rules } = await prebuildAndroid(project);
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).toContain(
      'android:dataExtractionRules="@xml/data_extraction_rules"',
    );
    // Expo's own manifest step reads this field; it must agree.
    expect(config.android).toMatchObject({ allowBackup: false });
    expect(rules).not.toContain("<include");
    for (const section of ["cloud-backup", "device-transfer"]) {
      const body = new RegExp(`<${section}>([\\s\\S]*?)</${section}>`).exec(
        rules,
      )?.[1];
      if (body === undefined) throw new Error(`No ${section} rules`);
      for (const domain of [
        "root",
        "file",
        "database",
        "sharedpref",
        "external",
        "device_root",
        "device_file",
        "device_database",
        "device_sharedpref",
      ])
        expect(body).toContain(`<exclude domain="${domain}" path="." />`);
    }
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("the session's keychain item is after-first-unlock, this device only, under the service native code reads", async () => {
  const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 1;
  const items = new Map<string, string>();
  const options: unknown[] = [];
  const store = keychainStore({
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    getItemAsync: async (key: string, given?: r<object>) => {
      options.push(given);
      return items.get(key) ?? null;
    },
    setItemAsync: async (key: string, value: string, given?: r<object>) => {
      options.push(given);
      items.set(key, value);
    },
    deleteItemAsync: async (key: string, given?: r<object>) => {
      options.push(given);
      items.delete(key);
    },
  });
  const cookies = createSessionCookies(
    store,
    "https://api.example.test",
    () => 0,
  );
  await cookies.update("session=token; Max-Age=60");
  expect(await cookies.header()).toBe("session=token");
  await cookies.clear();
  expect(items.size).toBe(0);
  expect(options.length).toBeGreaterThanOrEqual(4);
  // No keychainService, accessGroup or requireAuthentication: the iOS and
  // Android modules read the item from expo-secure-store's default service.
  for (const given of options)
    expect(given).toEqual({
      keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
});

test("the passcode warning shows only when the phone says it has none", () => {
  expect(passcodeNotice({ passcodeSet: false })).toContain("no passcode");
  expect(passcodeNotice({ passcodeSet: true })).toBeNull();
  // Not yet read, or the read failed: no warning on a guess.
  expect(passcodeNotice(undefined)).toBeNull();
});
