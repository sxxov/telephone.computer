import { expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTempDir } from "../../support/tmp";

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);
const module = join(messenger, "modules/connector-runtime");
const pairing = join(
  module,
  "android/src/main/java/computer/telephone/connectors/pairing",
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

/** The app's configured WhatsApp queries plugin, run through Expo's mod compiler. */
async function prebuildAndroid(
  project: string,
  runs: number,
  manifest: string,
) {
  const config = (await import(join(messenger, "app.config.ts"))) as {
    default: ExpoConfig;
  };
  const entry = config.default.plugins?.find(
    (plugin: unknown) =>
      typeof plugin === "string" && plugin.includes("android-whatsapp-queries"),
  );
  if (typeof entry !== "string")
    throw new Error("WhatsApp queries plugin not configured");
  const plugin = (await import(join(messenger, entry))) as {
    default: (config: r<ExpoConfig>) => ExpoConfig;
  };
  const main = join(project, "android/app/src/main");
  await mkdir(join(main, "res"), { recursive: true });
  await writeFile(join(main, "AndroidManifest.xml"), manifest);
  for (let run = 0; run < runs; run++)
    await configPlugins.compileModsAsync(
      plugin.default({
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
  return readFile(join(main, "AndroidManifest.xml"), "utf8");
}

test("the app can see WhatsApp: its package is named once in <queries>, beside the entries already there", async () => {
  for (const runs of [1, 2]) {
    const project = await makeTempDir("telephone-computer-queries-");
    const manifest = await prebuildAndroid(project, runs, MANIFEST);
    expect(manifest.match(/<queries>/g)).toHaveLength(1);
    expect(
      manifest.match(/<package android:name="com\.whatsapp"/g),
    ).toHaveLength(1);
    expect(manifest).toContain('<data android:scheme="https"');
    const bare = await prebuildAndroid(
      await makeTempDir("telephone-computer-queries-"),
      runs,
      BARE_MANIFEST,
    );
    expect(bare.match(/<queries>/g)).toHaveLength(1);
    expect(bare.match(/<package android:name="com\.whatsapp"/g)).toHaveLength(
      1,
    );
  }
});

test("the pairing activity is declared for picture-in-picture, in its own task, and not exported", async () => {
  const manifest = await readFile(
    join(module, "android/src/main/AndroidManifest.xml"),
    "utf8",
  );
  const activity = manifest.match(
    /<activity\s[^>]*android:name="computer\.telephone\.connectors\.pairing\.PairingCodeActivity"[^>]*\/>/s,
  )?.[0];
  expect(activity).toBeDefined();
  expect(activity).toContain('android:supportsPictureInPicture="true"');
  expect(activity).toContain('android:resizeableActivity="true"');
  expect(activity).toContain('android:exported="false"');
  expect(activity).toContain('android:launchMode="singleInstance"');
  // A resize into or out of picture-in-picture must not recreate the activity.
  for (const change of [
    "screenSize",
    "smallestScreenSize",
    "screenLayout",
    "orientation",
  ])
    expect(activity).toMatch(
      new RegExp(`android:configChanges="[^"]*\\b${change}\\b`),
    );
  expect(
    await readFile(join(pairing, "PairingCodeActivity.kt"), "utf8"),
  ).toContain("class PairingCodeActivity : Activity()");
});

test("the window is text only, its ratio is one the system accepts, and it enters picture-in-picture on leaving", async () => {
  const source = await readFile(
    join(pairing, "PairingCodeActivity.kt"),
    "utf8",
  );
  // Picture-in-picture takes no touch input: no control may be drawn in it.
  expect(source).not.toMatch(
    /Button|EditText|CheckBox|Switch|SeekBar|setOnClickListener|setOnTouchListener|setRemoteActions|setActions/,
  );
  const ratio = source.match(/Rational\((\d+), (\d+)\)/);
  const width = Number(ratio?.[1]);
  const height = Number(ratio?.[2]);
  // setAspectRatio accepts 2.39:1 down to 1:2.39 and does not check it.
  expect(width / height).toBeLessThanOrEqual(2.39);
  expect(width / height).toBeGreaterThanOrEqual(1 / 2.39);
  expect(source).toContain("setAutoEnterEnabled");
  expect(source).toMatch(
    /SDK_INT >= Build\.VERSION_CODES\.S\) builder\.setAutoEnterEnabled/,
  );
  expect(source).toMatch(
    /override fun onUserLeaveHint[\s\S]*SDK_INT < Build\.VERSION_CODES\.S[\s\S]*enterPictureInPictureMode/,
  );
});

test("the fallback notification hides the code on a locked screen, and the code is never logged or put in an intent or URL", async () => {
  const display = await readFile(
    join(pairing, "PairingCodeDisplay.kt"),
    "utf8",
  );
  const activity = await readFile(
    join(pairing, "PairingCodeActivity.kt"),
    "utf8",
  );
  expect(display).toContain("setOngoing(true)");
  expect(display).toContain(
    "setVisibility(NotificationCompat.VISIBILITY_PRIVATE)",
  );
  expect(display).toContain("setPublicVersion(hidden)");
  expect(display).toMatch(/hidden =[\s\S]*?\.build\(\)/);
  // The public version names no code.
  const hidden = display.match(/val hidden =([\s\S]*?)\.build\(\)/)?.[1] ?? "";
  expect(hidden).not.toMatch(/code\.|\$|\+/);
  for (const source of [display, activity]) {
    expect(source).not.toMatch(
      /putExtra|Uri\.|setData|setDataAndType|Uri\.parse/,
    );
    // Every log line is a fixed string with at most a presentation or a reason.
    for (const line of source
      .split("\n")
      .filter((text) => /\bLog\.[a-z]\(/.test(text)))
      expect(line.replace(/\$(presentation|reason)\b/g, "")).not.toMatch(
        /\$|\+/,
      );
  }
  const ios = await readFile(
    join(module, "ios/PairingCodePlatform.swift"),
    "utf8",
  );
  for (const line of ios
    .split("\n")
    .filter((text) => /\blog\.[a-z]+\(/.test(text)))
    expect(line.replace(/\\\(reason, privacy: \.public\)/g, "")).not.toContain(
      "\\(",
    );
});

test("opening WhatsApp uses its launch intent alone: no deep link, no extras", async () => {
  const display = await readFile(
    join(pairing, "PairingCodeDisplay.kt"),
    "utf8",
  );
  expect(display).toContain('const val WHATSAPP = "com.whatsapp"');
  expect(display).toContain("getLaunchIntentForPackage(WHATSAPP)");
  const ios = await readFile(
    join(module, "ios/PairingCodePlatform.swift"),
    "utf8",
  );
  expect(ios).toContain('URL(string: "whatsapp://app")');
  expect(ios).not.toMatch(/whatsapp:\/\/(send|settings|linked)/);
});
