import { expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTempDir } from "../../support/tmp";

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
const plugin = (
  (await import(join(messenger, "plugins/android-font-scale.cjs"))) as {
    default: (config: r<ExpoConfig>) => ExpoConfig;
  }
).default;

/** The manifest as Expo's template writes it: the main activity handles the configuration changes it lists. */
const manifest = (
  changes: string,
) => `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="computer.telephone.messenger">
  <application android:name=".MainApplication">
    <activity android:name=".MainActivity" android:configChanges="${changes}" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.MAIN"/>
        <category android:name="android.intent.category.LAUNCHER"/>
      </intent-filter>
    </activity>
  </application>
</manifest>
`;

async function prebuilt(changes: string): Promise<string> {
  const project = await makeTempDir("android-font-scale");
  try {
    const main = join(project, "android/app/src/main");
    await mkdir(main, { recursive: true });
    await writeFile(join(main, "AndroidManifest.xml"), manifest(changes));
    await configPlugins.compileModsAsync(
      plugin({
        name: "telephone.computer",
        slug: "telephone-computer",
        android: { package: "computer.telephone.messenger" },
      }),
      {
        projectRoot: project,
        platforms: ["android"],
        assertMissingModProviders: false,
      },
    );
    return await readFile(join(main, "AndroidManifest.xml"), "utf8");
  } finally {
    await rm(project, { recursive: true, force: true });
  }
}

test("the main activity handles a text size change itself, so the open screen stays open, and keeps the changes it already handled", async () => {
  const written = await prebuilt("keyboard|orientation|uiMode");
  expect(written).toContain(
    'android:configChanges="keyboard|orientation|uiMode|fontScale"',
  );
});

test("a manifest that already handles it is left as it is", async () => {
  const written = await prebuilt("keyboard|fontScale|uiMode");
  expect(written).toContain(
    'android:configChanges="keyboard|fontScale|uiMode"',
  );
});

test("the app config lists the plugin", async () => {
  const config = (await import(join(messenger, "app.config.ts"))) as {
    default: ExpoConfig;
  };
  expect(
    config.default.plugins?.some(
      (entry: unknown) =>
        entry === "./plugins/android-font-scale.cjs" ||
        (Array.isArray(entry) &&
          entry[0] === "./plugins/android-font-scale.cjs"),
    ),
  ).toBe(true);
});
