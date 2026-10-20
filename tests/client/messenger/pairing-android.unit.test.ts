import { expect, test } from "bun:test";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTempDir } from "../../support/tmp";
import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";
import { OLD_TEAL } from "./ui-colour.support";

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);
const module = join(messenger, "modules/connector-runtime");
const messengerModule = module;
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

/** A source file of the pairing package. */
const kotlin = (name: string) => readFile(join(pairing, name), "utf8");

/** Kotlin without its comments, for what the code does rather than what it says. */
const withoutComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("the window draws no control on its content, its ratio is one the system accepts, and it floats as soon as it opens", async () => {
  const source = await kotlin("PairingCodeActivity.kt");
  // Picture-in-picture takes no touch on the content: the buttons are the system overlay's actions, never views.
  expect(source).not.toMatch(
    /Button\(|EditText|CheckBox|Switch|SeekBar|setOnClickListener|setOnTouchListener|isClickable|isFocusable/,
  );
  const ratio = source.match(/Rational\((\d+), (\d+)\)/);
  const width = Number(ratio?.[1]);
  const height = Number(ratio?.[2]);
  // setAspectRatio accepts 2.39:1 down to 1:2.39 and does not check it.
  expect(width / height).toBeLessThanOrEqual(2.39);
  expect(width / height).toBeGreaterThanOrEqual(1 / 2.39);
  // It enters picture-in-picture itself on its first resume, once, and falls back to the notification when refused.
  expect(source).toMatch(
    /override fun onResume[\s\S]*render\(\) && !entering && !enteredPictureInPicture\) enterPictureInPicture\(\)/,
  );
  expect(source).toMatch(
    /if \(!enterPictureInPictureMode\(pictureInPictureParams\(\)\)\) \{\s*PairingCodeDisplay\.enterRefused\(this\)\s*finishAndRemoveTask\(\)/,
  );
  // Auto-enter only fires when the person leaves by gesture, and the window is already floating then.
  expect(withoutComments(source)).not.toContain("setAutoEnterEnabled");
  expect(withoutComments(source)).not.toContain("onUserLeaveHint");
  // Not video: a resize is not seamless.
  expect(source).toMatch(
    /SDK_INT >= Build\.VERSION_CODES\.S\) \{\s*builder\.setSeamlessResizeEnabled\(false\)/,
  );
  // Expanding returns to the app; closing ends the window.
  expect(source).toMatch(
    /if \(started\) returnToApp\(\) else finishAndRemoveTask\(\)/,
  );
});

test("Back and Next are the window's picture-in-picture actions, each off at its end, and Return to app takes their place once WhatsApp has answered", async () => {
  const source = await kotlin("PairingCodeActivity.kt");
  expect(source).toContain(".setActions(actions())");
  // Back, then Next, each enabled by what the slideshow can still do.
  expect(source).toMatch(
    /action\(ACTION_BACK, R\.drawable\.ic_pairing_back, R\.string\.pairing_back, held\?\.canGoBack == true\)/,
  );
  expect(source).toMatch(
    /action\(ACTION_NEXT, R\.drawable\.ic_pairing_next, R\.string\.pairing_next, held\?\.canGoNext == true\)/,
  );
  expect(source).toMatch(
    /if \(held\?\.result != null\) return listOf\(action\(ACTION_RETURN, R\.drawable\.ic_pairing_return, R\.string\.pairing_return, true\)\)/,
  );
  // The system allows three custom actions; the window never sets more than two at once.
  // Each is a broadcast the window alone receives: immutable, to this package, and not exported.
  expect(source).toContain("PendingIntent.getBroadcast(");
  expect(source).toContain("Intent(name).setPackage(packageName)");
  expect(source).toContain("PendingIntent.FLAG_IMMUTABLE");
  expect(source).toContain("ContextCompat.RECEIVER_NOT_EXPORTED");
  expect(source).toMatch(
    /ACTION_BACK -> PairingCodeDisplay\.move\(forward = false\)/,
  );
  expect(source).toMatch(
    /ACTION_NEXT -> PairingCodeDisplay\.move\(forward = true\)/,
  );
  expect(source).toMatch(/ACTION_RETURN -> returnToApp\(\)/);
  expect(source).toContain("unregisterReceiver(commands)");
  // The window's action icons are white vectors the system tints, and have titles in resources.
  for (const icon of ["back", "next", "return"]) {
    const xml = await readFile(
      join(res, `drawable/ic_pairing_${icon}.xml`),
      "utf8",
    );
    expect(xml).toContain("<vector");
    expect(
      new Set(
        [...xml.matchAll(/android:fillColor="([^"]+)"/g)].map(
          (match) => match[1],
        ),
      ),
    ).toEqual(new Set(["#FFFFFFFF"]));
  }
  const strings = await readFile(
    join(res, "values/pairing_strings.xml"),
    "utf8",
  );
  expect(strings).toContain('<string name="pairing_back">Back</string>');
  expect(strings).toContain('<string name="pairing_next">Next</string>');
  expect(strings).toContain(
    '<string name="pairing_return">Return to app</string>',
  );
});

test("the slideshow's rules are plain Kotlin, and the state is held outside the activity and mirrored to the app", async () => {
  const guide = await kotlin("PairingGuide.kt");
  expect(guide).not.toMatch(/^import /m);
  const display = await kotlin("PairingCodeDisplay.kt");
  // The state and every move live in the display, so a recreated window keeps the step.
  expect(display).toContain("private var guide: PairingGuide? = null");
  expect(display).toContain("fun move(forward: Boolean)");
  expect(display).toContain("@Volatile var mirror: ((String) -> Unit)? = null");
  // Each change reaches the app as one event with the step, whether the window is open and how the link ended: never the code.
  const published =
    display.match(/private fun publish\(\) \{([\s\S]*?)\n    \}/)?.[1] ?? "";
  expect(published).toContain('.put("step", held.step)');
  expect(published).toContain('.put("open", windowOpen)');
  expect(published).toContain('.put("result", held.result ?: JSONObject.NULL)');
  expect(published).not.toMatch(/code|Code/);
  const module = await readFile(
    join(
      messengerModule,
      "android/src/main/java/computer/telephone/connectors/ConnectorRuntimeModule.kt",
    ),
    "utf8",
  );
  expect(module).toContain('"onPairingGuideChange"');
  expect(module).toContain(
    'sendEvent("onPairingGuideChange", mapOf("change" to change))',
  );
  expect(module).toContain(
    '"startPairingGuide", "showPairingCode", "endPairingCode", "openWhatsApp" ->',
  );
});

test("opening the pairing page opens the window at once, and WhatsApp opening moves it on from step 1; an answer from WhatsApp stays in it for Return to app", async () => {
  const display = await kotlin("PairingCodeDisplay.kt");
  // The page's start opens the window before any code exists.
  expect(display).toMatch(
    /private fun startGuide[\s\S]*guide = PairingGuide\(\)[\s\S]*launchWindow\(context, from\)/,
  );
  // Continue in WhatsApp advances the slideshow once the intent has started.
  expect(display).toMatch(
    /windowUp -> \{\s*host\.startActivity\(launch\.addFlags\(Intent\.FLAG_ACTIVITY_NEW_TASK\)\)\s*moved\(held\.opened\(\)\)/,
  );
  // With the window not up yet, it comes first and opens WhatsApp once it is.
  expect(display).toContain("openAfterEnter = true");
  // The answer stays in the window only while the app is away; with the app in front it closes.
  expect(display).toMatch(
    /held != null && windowUp && !appForeground && reason in PairingGuide\.RESULTS/,
  );
  // The notification fallback is for when no window is open.
  expect(display).toMatch(
    /fun appLeft[\s\S]*current != null && !windowOpen\) postNotification/,
  );
});

test("every step but the code has a picture: the owner's file in assets/pairing if there is one, a placeholder of ours if not", async () => {
  const art = await kotlin("PairingSlideArt.kt");
  expect(art).toContain('private const val DIRECTORY = "pairing"');
  expect(art).toContain('listOf("gif", "webp", "png", "jpg")');
  expect(art).toContain('"slide-$step.$it"');
  // An animated picture loops; before Android 9 its first frame shows.
  expect(art).toContain("REPEAT_INFINITE");
  expect(art).toContain("Build.VERSION_CODES.P");
  const placeholders = [
    ...art.matchAll(/R\.drawable\.pairing_placeholder_(\d)/g),
  ].map((match) => Number(match[1]));
  expect(placeholders).toEqual([1, 2, 3, 4, 5]);
  for (const step of placeholders) {
    const xml = await readFile(
      join(res, `drawable/pairing_placeholder_${String(step)}.xml`),
      "utf8",
    );
    expect(xml).toContain("<vector");
    // They name their own replacement, so swapping one is dropping a file where it says.
    expect(xml).toContain(
      `android/src/main/assets/pairing/slide-${String(step)}.gif`,
    );
    // Every colour is a resource of the window (light and dark), but the brand's own green.
    for (const colour of xml.matchAll(/(?:fillColor|strokeColor)="([^"]+)"/g))
      expect(colour[1]).toMatch(/^(@color\/pairing_\w+|#25D366|#FFFFFF)$/);
  }
  // The folder exists to be dropped into, and holds only files the window would read: a step's picture, named for its step.
  for (const file of await readdir(
    join(module, "android/src/main/assets/pairing"),
  ))
    expect(file).toMatch(/^(\.gitkeep|slide-[1-5]\.(gif|webp|png|jpg))$/);
  // The activity asks for the picture by step, only for the steps that have one.
  const activity = await kotlin("PairingCodeActivity.kt");
  expect(activity).toContain("PairingSlideArt.load(this, step)");
});

test("the window is one line of large instruction under its picture, with the step dots, and says its step to a screen reader", async () => {
  const activity = await kotlin("PairingCodeActivity.kt");
  expect(activity).toMatch(
    /caption = TextView\(this\)\.apply \{[\s\S]*maxLines = 2[\s\S]*setAutoSizeTextTypeUniformWithConfiguration\(12, 18, 1, TypedValue\.COMPLEX_UNIT_SP\)/,
  );
  expect(activity).toContain("R.string.pairing_step_counter");
  const strings = await readFile(
    join(res, "values/pairing_strings.xml"),
    "utf8",
  );
  expect(strings).toContain(
    '<string name="pairing_step_counter">Step %1$d of %2$d: %3$s</string>',
  );
  // The controls hint is only on the first step, where the window is first seen.
  expect(activity).toContain(
    "hint.visibility = if (step == 1) View.VISIBLE else View.GONE",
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
  // Each is the design system's Android value of a colour role (src/ui/theme/colors.ts),
  // light and dark, so the window cannot drift from the app: a floating window is a modal
  // surface, and the code's chip is raised on it (R-1).
  const { surface, text } = COLOR_ROLES;
  const roleOf = {
    pairing_surface: surface.modal.base,
    pairing_code_container: surface.modal.raised,
    pairing_on_code_container: text.primary,
    pairing_on_surface: text.primary,
    pairing_on_surface_variant: text.secondary,
  } as const;
  expect(Object.keys(roleOf).sort()).toEqual([...used].sort());
  for (const [name, role] of Object.entries(roleOf)) {
    expect(light[name]).toBe(role.android.light);
    expect(dark[name]).toBe(role.android.dark);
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
