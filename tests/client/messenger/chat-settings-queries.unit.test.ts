import { expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTempDir } from "../../support/tmp";

// Android 11 and later hide other apps unless the manifest names them, so
// Open in app can ask whether Instagram or Messenger is installed
// (`Linking.canOpenURL`) only for the schemes the manifest's <queries> lists, and
// the same plugin names WhatsApp's package for the launch intent.

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);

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

const SCHEMES = ["instagram", "fb-messenger"];
const MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <queries>
    <intent>
      <action android:name="android.intent.action.VIEW" />
      <data android:scheme="https" />
    </intent>
  </queries>
  <application android:name=".MainApplication" />
</manifest>
`;
const BARE_MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:name=".MainApplication" />
</manifest>
`;

/** The app's configured plugin, run through Expo's mod compiler `runs` times over a manifest. */
async function prebuild(runs: number, manifest: string): Promise<string> {
  const project = await makeTempDir("telephone-computer-app-queries-");
  const config = (await import(join(messenger, "app.config.ts"))) as {
    default: ExpoConfig;
  };
  const entry = config.default.plugins?.find(
    (plugin: unknown) =>
      Array.isArray(plugin) &&
      String(plugin[0]).includes("android-app-queries"),
  ) as [string, Record<string, unknown>] | undefined;
  if (entry === undefined) throw new Error("App queries plugin not configured");
  const plugin = (await import(join(messenger, entry[0]))) as {
    default: (
      config: r<ExpoConfig>,
      props: r<Record<string, unknown>>,
    ) => ExpoConfig;
  };
  const main = join(project, "android/app/src/main");
  await mkdir(join(main, "res"), { recursive: true });
  await writeFile(join(main, "AndroidManifest.xml"), manifest);
  for (let run = 0; run < runs; run++)
    await configPlugins.compileModsAsync(
      plugin.default(
        {
          name: "telephone.computer",
          slug: "telephone-computer",
          android: { package: "computer.telephone.messenger" },
        },
        entry[1],
      ),
      {
        projectRoot: project,
        platforms: ["android"],
        assertMissingModProviders: false,
      },
    );
  return readFile(join(main, "AndroidManifest.xml"), "utf8");
}

/** How many `<intent>` entries of the manifest view this scheme. */
function views(manifest: string, scheme: string): number {
  return (
    manifest.match(
      new RegExp(
        `<intent>\\s*<action android:name="android.intent.action.VIEW"\\s*/>\\s*<data android:scheme="${scheme}"\\s*/>\\s*</intent>`,
        "g",
      ),
    ) ?? []
  ).length;
}

/** How many `<package>` entries of the manifest name WhatsApp. */
function whatsapp(manifest: string): number {
  return (manifest.match(/<package android:name="com\.whatsapp"/g) ?? [])
    .length;
}

test("the app can ask whether Instagram and Messenger are installed and can see WhatsApp: each scheme and the package are in <queries> once, beside the entries already there", async () => {
  for (const runs of [1, 2]) {
    const manifest = await prebuild(runs, MANIFEST);
    expect(manifest.match(/<queries>/g)).toHaveLength(1);
    for (const scheme of SCHEMES) expect(views(manifest, scheme)).toBe(1);
    expect(whatsapp(manifest)).toBe(1);
    expect(manifest).toContain('<data android:scheme="https"');
    const bare = await prebuild(runs, BARE_MANIFEST);
    expect(bare.match(/<queries>/g)).toHaveLength(1);
    for (const scheme of SCHEMES) expect(views(bare, scheme)).toBe(1);
    expect(whatsapp(bare)).toBe(1);
  }
});
