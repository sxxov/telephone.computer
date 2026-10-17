import { expect, test } from "bun:test";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTempDir } from "../../support/tmp";
import { TOKENS } from "../../../packages/client/messenger/src/ui/theme/tokens";
import { OLD_TEAL } from "./ui-colour.support";

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);
const module = join(messenger, "modules/connector-runtime");
const pairing = join(
  module,
  "android/src/main/java/computer/telephone/connectors/pairing",
);
const res = join(module, "android/src/main/res");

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

/** The app's configured app queries plugin (WhatsApp is one of its packages), run through Expo's mod compiler. */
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
  // The theme is the module's own, light or dark by the system (NU-14).
  expect(activity).toContain('android:theme="@style/PairingCodeTheme"');
  // A resize into or out of picture-in-picture must not recreate the activity.
  for (const change of [
    "screenSize",
    "smallestScreenSize",
    "screenLayout",
    "orientation",
    // Light to dark re-colours the views in place: recreating would open WhatsApp again.
    "uiMode",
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

// NU-14: platform conventions on the Android surfaces.

/** The `<color>` entries of one resource file, by name. */
async function colors(directory: string) {
  const xml = await readFile(
    join(res, directory, "pairing_colors.xml"),
    "utf8",
  );
  return Object.fromEntries(
    [...xml.matchAll(/<color name="(\w+)">([^<]+)<\/color>/g)].map(
      (match) => [match[1]!, match[2]!] as const,
    ),
  );
}

/** The colour resource files a resource directory holds. */
async function colorFiles(directory: string) {
  return (await readdir(join(res, directory))).filter((name) =>
    name.endsWith("colors.xml"),
  );
}

/** WCAG contrast ratio of two `#RRGGBB` colours. */
function contrast(a: string, b: string) {
  const luminance = (hex: string) => {
    const [red, green, blue] = [1, 3, 5].map((at) => {
      const unit = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
      return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

test("the notification's small icon is a monochrome ic_stat drawable, not the launcher icon", async () => {
  const display = await readFile(
    join(pairing, "PairingCodeDisplay.kt"),
    "utf8",
  );
  expect(display.match(/\.setSmallIcon\(([^)]*)\)/g)).toEqual([
    ".setSmallIcon(R.drawable.ic_stat_pairing)",
    ".setSmallIcon(R.drawable.ic_stat_pairing)",
  ]);
  expect(display).not.toContain("applicationInfo.icon");
  const icon = await readFile(
    join(res, "drawable/ic_stat_pairing.xml"),
    "utf8",
  );
  expect(icon).toContain("<vector");
  // One colour: the status bar tints the icon, so only its shape matters.
  const fills = [...icon.matchAll(/android:fillColor="([^"]+)"/g)].map(
    (match) => match[1],
  );
  expect(fills.length).toBeGreaterThan(0);
  expect(new Set(fills)).toEqual(new Set(["#FFFFFFFF"]));
  expect(icon).not.toMatch(/gradient|aapt:attr|strokeColor|<bitmap|<group/);
  expect(icon).toContain('android:width="24dp"');
});

test("the window takes its colours from theme resources: the app's fixed monochrome scheme, light and dark", async () => {
  const activity = await readFile(
    join(pairing, "PairingCodeActivity.kt"),
    "utf8",
  );
  // No colour literals in the activity: every colour is a resource.
  expect(activity).not.toMatch(/Color\.parseColor|Color\.rgb|#[0-9A-Fa-f]{6}/);
  const used = new Set<string>(
    [...activity.matchAll(/R\.color\.(\w+)/g)].map((match) => match[1]!),
  );
  expect([...used].sort()).toEqual([
    "pairing_code_container",
    "pairing_on_code_container",
    "pairing_on_surface",
    "pairing_on_surface_variant",
    "pairing_surface",
  ]);
  // Light and night define every name the activity reads. There is no dynamic (Material You)
  // variant: the app keeps its own monochrome Material 3 scheme (ui.md sections 1.1 and 1.2, C135).
  const light = await colors("values");
  const dark = await colors("values-night");
  for (const set of [light, dark])
    expect(Object.keys(set).sort()).toEqual([...used].sort());
  for (const directory of await readdir(res))
    expect(await colorFiles(directory)).toEqual(
      directory === "values" || directory === "values-night"
        ? ["pairing_colors.xml"]
        : [],
    );
  for (const set of [light, dark])
    for (const value of Object.values(set)) {
      expect(value).toMatch(/^#[0-9A-F]{6}$/);
      // None is the old teal, and each is a grey with no hue.
      expect(OLD_TEAL).not.toContain(value);
      const channels = [1, 3, 5].map((at) =>
        Number.parseInt(value.slice(at, at + 2), 16),
      );
      expect(Math.max(...channels) - Math.min(...channels)).toBe(0);
    }
  for (const name of used) expect(dark[name]).not.toBe(light[name]);
  // Each is the design system's Android value of a token (src/ui/theme/tokens.ts), light
  // and dark, so the window cannot drift from the app.
  const tokenOf = {
    pairing_surface: "floating",
    pairing_code_container: "accent",
    pairing_on_code_container: "accentForeground",
    pairing_on_surface: "foreground",
    pairing_on_surface_variant: "mutedForeground",
  } as const;
  expect(Object.keys(tokenOf).sort()).toEqual([...used].sort());
  for (const [name, token] of Object.entries(tokenOf)) {
    expect(light[name]).toBe(TOKENS[token].android.light);
    expect(dark[name]).toBe(TOKENS[token].android.dark);
  }
  // Text reads on its background in both static appearances (4.5:1).
  for (const set of [light, dark]) {
    expect(
      contrast(set.pairing_on_surface!, set.pairing_surface!),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(set.pairing_on_surface_variant!, set.pairing_surface!),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(set.pairing_on_code_container!, set.pairing_code_container!),
    ).toBeGreaterThanOrEqual(4.5);
  }
  // Appearance changes re-colour the views in place; recreating would open WhatsApp again.
  expect(activity).toMatch(
    /override fun onConfigurationChanged[\s\S]*applyColors\(\)/,
  );
  expect(activity).not.toContain("recreate()");
});

test("the window's theme is the device's light theme by day and its dark theme by night, on the surface colour", async () => {
  const day = await readFile(join(res, "values/pairing_themes.xml"), "utf8");
  const night = await readFile(
    join(res, "values-night/pairing_themes.xml"),
    "utf8",
  );
  expect(day).toContain('<style name="PairingCodeTheme"');
  expect(day).toContain(
    'parent="@android:style/Theme.DeviceDefault.Light.NoActionBar"',
  );
  expect(night).toContain('<style name="PairingCodeTheme"');
  expect(night).toContain(
    'parent="@android:style/Theme.DeviceDefault.NoActionBar"',
  );
  for (const theme of [day, night])
    expect(theme).toContain(
      '<item name="android:windowBackground">@color/pairing_surface</item>',
    );
});
