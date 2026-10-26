import { expect, test } from "bun:test";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { makeTempDir } from "../../support/tmp";
import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";
import { OLD_TEAL } from "./ui-colour.support";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const messenger = join(root, "packages/client/messenger/");
// The pbxproj and Info.plist `expo prebuild` generates for this app before the
// Live Activity plugin runs (Sentry, Google and Apple sign-in plugins applied).
const fixture = join(root, "tests/fixtures/expo-ios-app");

type ExpoConfig = Record<string, unknown> & {
  plugins?: unknown[];
  extra?: unknown;
};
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

// The Xcode project library behind Expo's config plugins, parsed the way
// the plugin edits it.
type Objects = Record<string, Record<string, any>>;
type XcodeProject = {
  parseSync(): void;
  hash: { project: { objects: Objects } };
};
const xcodeEntry = Bun.resolveSync(
  "xcode",
  dirname(
    Bun.resolveSync(
      "@expo/config-plugins",
      dirname(Bun.resolveSync("expo/config-plugins", messenger)),
    ),
  ),
);
const xcode = (await import(xcodeEntry)) as {
  default: { project(path: string): XcodeProject };
};

type Plugin = (config: r<ExpoConfig>, options: r<object>) => ExpoConfig;
const appConfig = (await import(join(messenger, "app.config.ts"))) as {
  default: ExpoConfig;
};

function configuredEntry(name: string) {
  return appConfig.default.plugins?.find(
    (plugin: unknown) =>
      (typeof plugin === "string" && plugin.includes(name)) ||
      (Array.isArray(plugin) &&
        typeof plugin[0] === "string" &&
        plugin[0].includes(name)),
  );
}

/** The app's configured Live Activity plugin and the options it passes it. */
async function configuredPlugin() {
  const entry = configuredEntry("ios-pairing-live-activity") as
    [string, object] | undefined;
  if (entry === undefined)
    throw new Error("Live Activity plugin not configured");
  const loaded = (await import(join(messenger, entry[0]))) as {
    default: Plugin;
  };
  return { plugin: loaded.default, options: entry[1] };
}

async function writeProject(project: string) {
  const ios = join(project, "ios");
  await mkdir(join(ios, "telephonecomputer.xcodeproj"), { recursive: true });
  await mkdir(join(ios, "telephonecomputer"), { recursive: true });
  await copyFile(
    join(fixture, "project.pbxproj"),
    join(ios, "telephonecomputer.xcodeproj/project.pbxproj"),
  );
  await copyFile(
    join(fixture, "Info.plist"),
    join(ios, "telephonecomputer/Info.plist"),
  );
}

/** Runs the plugin over the project as `expo prebuild` does; returns the config it ends with. */
async function prebuildIos(project: string, config: r<ExpoConfig>) {
  const { plugin, options } = await configuredPlugin();
  return configPlugins.compileModsAsync(plugin(config, options), {
    projectRoot: project,
    platforms: ["ios"],
    assertMissingModProviders: false,
  });
}

// The app's own icons, as the app config names them (relative to the app); the
// plugin resolves them against the project root, so the test gives absolute paths.
const configuredIcons = (
  appConfig.default.ios as { icon: { light: string; dark: string } }
).icon;
const lightIcon = join(messenger, configuredIcons.light);
const darkIcon = join(messenger, configuredIcons.dark);

const app = {
  name: "telephone.computer",
  slug: "telephone-computer",
  version: "0.1.0",
  icon: lightIcon,
  ios: {
    bundleIdentifier: "computer.telephone.messenger",
    icon: { light: lightIcon, dark: darkIcon },
  },
} as const;

function parse(project: string): Objects {
  const path = join(project, "ios/telephonecomputer.xcodeproj/project.pbxproj");
  const parsed = xcode.default.project(path);
  parsed.parseSync();
  return parsed.hash.project.objects;
}

const unquote = (value: unknown) => String(value).replaceAll('"', "");

function targetNamed(objects: r<Objects>, name: string) {
  const found = Object.entries(objects.PBXNativeTarget ?? {}).filter(
    ([key, value]) => !key.endsWith("_comment") && unquote(value.name) === name,
  );
  expect(found).toHaveLength(1);
  return found[0]![1];
}

function settingsOf(objects: r<Objects>, target: r<Record<string, any>>) {
  const list = objects.XCConfigurationList![target.buildConfigurationList]!;
  return list.buildConfigurations.map(
    (entry: r<{ value: string }>) =>
      objects.XCBuildConfiguration![entry.value]!.buildSettings,
  );
}

function phaseFiles(objects: r<Objects>, section: string, uuid: string) {
  return objects[section]![uuid].files.map((file: r<{ comment: string }>) =>
    unquote(file.comment).replace(/ in .*$/, ""),
  );
}

test("the app passes the plugin its iOS deployment target and the Android queries plugin", async () => {
  const { options } = await configuredPlugin();
  const build = appConfig.default.plugins?.find(
    (plugin: unknown) =>
      Array.isArray(plugin) && plugin[0] === "expo-build-properties",
  ) as [string, { ios: { deploymentTarget: string } }] | undefined;
  expect(options).toEqual({
    deploymentTarget: build?.[1].ios.deploymentTarget,
  });
  expect(options).toEqual({ deploymentTarget: "26.0" });
  expect(configuredEntry("android-app-queries")).toBeDefined();
});

test("prebuild adds the widget extension target, its files and the app's embed of it", async () => {
  const project = await makeTempDir("telephone-computer-live-activity-");
  await writeProject(project);
  const result = await prebuildIos(project, app);

  // The extension's own folder: sources (the shared attributes type is a copy of the module's), plist, entitlements.
  const widget = join(project, "ios/PairingCodeWidget");
  expect(
    await readFile(join(widget, "PairingCodeLiveActivity.swift"), "utf8"),
  ).toBe(
    await readFile(
      join(messenger, "plugins/pairing-widget/PairingCodeLiveActivity.swift"),
      "utf8",
    ),
  );
  expect(
    await readFile(join(widget, "PairingCodeAttributes.swift"), "utf8"),
  ).toBe(
    await readFile(
      join(
        messenger,
        "modules/connector-runtime/ios/PairingCodeAttributes.swift",
      ),
      "utf8",
    ),
  );
  const plist = await readFile(
    join(widget, "PairingCodeWidget-Info.plist"),
    "utf8",
  );
  expect(plist).toContain("<string>com.apple.widgetkit-extension</string>");
  expect(
    await readFile(join(widget, "PairingCodeWidget.entitlements"), "utf8"),
  ).toContain("<dict/>");
  // Expo picks the app's Info.plist by globbing ios/*/Info.plist: the extension's must not match.
  const matches = [...new Bun.Glob("ios/*/Info.plist").scanSync(project)];
  expect(matches).toEqual(["ios/telephonecomputer/Info.plist"]);

  // The app says it supports Live Activities.
  expect(
    await readFile(join(project, "ios/telephonecomputer/Info.plist"), "utf8"),
  ).toMatch(/<key>NSSupportsLiveActivities<\/key>\s*<true\/>/);

  // EAS gets the extension's bundle id and entitlements.
  expect(
    (result.extra as any).eas.build.experimental.ios.appExtensions,
  ).toEqual([
    {
      targetName: "PairingCodeWidget",
      bundleIdentifier: "computer.telephone.messenger.PairingCodeWidget",
      entitlements: {},
    },
  ]);

  const objects = parse(project);
  const extension = targetNamed(objects, "PairingCodeWidget");
  expect(unquote(extension.productType)).toBe(
    "com.apple.product-type.app-extension",
  );
  const phases = extension.buildPhases.map(
    (phase: r<{ comment: string }>) => phase.comment,
  );
  expect(phases).toEqual(["Sources", "Resources", "Frameworks"]);
  const [sources, , frameworks] = extension.buildPhases.map(
    (phase: r<{ value: string }>) => phase.value,
  );
  expect(phaseFiles(objects, "PBXSourcesBuildPhase", sources)).toEqual([
    "PairingCodeLiveActivity.swift",
    "PairingCodeAttributes.swift",
  ]);
  expect(phaseFiles(objects, "PBXFrameworksBuildPhase", frameworks)).toEqual([
    "WidgetKit.framework",
    "SwiftUI.framework",
  ]);
  for (const settings of settingsOf(objects, extension)) {
    expect(unquote(settings.PRODUCT_BUNDLE_IDENTIFIER)).toBe(
      "computer.telephone.messenger.PairingCodeWidget",
    );
    expect(unquote(settings.INFOPLIST_FILE)).toBe(
      "PairingCodeWidget/PairingCodeWidget-Info.plist",
    );
    expect(unquote(settings.CODE_SIGN_ENTITLEMENTS)).toBe(
      "PairingCodeWidget/PairingCodeWidget.entitlements",
    );
    expect(String(settings.IPHONEOS_DEPLOYMENT_TARGET)).toBe("26.0");
    expect(unquote(settings.MARKETING_VERSION)).toBe("0.1.0");
    expect(unquote(settings.CURRENT_PROJECT_VERSION)).toBe("1");
    expect(settings.APPLICATION_EXTENSION_API_ONLY).toBe("YES");
  }

  // The app builds it first and embeds it in PlugIns (destination 13).
  const appTarget = targetNamed(objects, "telephonecomputer");
  expect(appTarget.dependencies).toHaveLength(1);
  const dependency =
    objects.PBXTargetDependency![appTarget.dependencies[0].value];
  expect(dependency.target).toBe(
    Object.keys(objects.PBXNativeTarget!).find(
      (key) => objects.PBXNativeTarget![key] === extension,
    ),
  );
  const embed = Object.values(objects.PBXCopyFilesBuildPhase ?? {}).filter(
    (phase) => typeof phase === "object",
  );
  expect(embed).toHaveLength(1);
  expect(embed[0]!.dstSubfolderSpec).toBe(13);
  expect(
    embed[0]!.files.map((file: r<{ comment: string }>) => file.comment),
  ).toEqual(["PairingCodeWidget.appex in Copy Files"]);
  expect(
    appTarget.buildPhases.map((phase: r<{ comment: string }>) => phase.comment),
  ).toContain("Copy Files");

  // Nothing the library cannot infer is written as text, and the plist and entitlements are not compiled or copied.
  const text = await readFile(
    join(project, "ios/telephonecomputer.xcodeproj/project.pbxproj"),
    "utf8",
  );
  expect(text).not.toContain("undefined");
  expect(text).not.toContain("PairingCodeWidget-Info.plist in");
  expect(text).not.toContain("PairingCodeWidget.entitlements in");
});

test("a prebuild over an existing project adds nothing twice", async () => {
  const project = await makeTempDir("telephone-computer-live-activity-");
  await writeProject(project);
  await prebuildIos(project, app);
  const path = join(project, "ios/telephonecomputer.xcodeproj/project.pbxproj");
  const once = await readFile(path, "utf8");
  await prebuildIos(project, app);
  expect(await readFile(path, "utf8")).toBe(once);
  const objects = parse(project);
  expect(
    Object.keys(objects.PBXNativeTarget!).filter(
      (key) => !key.endsWith("_comment"),
    ),
  ).toHaveLength(2);
  expect(targetNamed(objects, "telephonecomputer").dependencies).toHaveLength(
    1,
  );
});

test("the plugin refuses a build with no bundle id, no deployment target or no app icon", async () => {
  const { plugin, options } = await configuredPlugin();
  expect(() => plugin(app, {})).toThrow("needs a deploymentTarget");
  expect(() => plugin({ name: "x", slug: "x" }, options)).toThrow(
    "needs ios.bundleIdentifier",
  );
  expect(() =>
    plugin(
      { name: "x", slug: "x", ios: { bundleIdentifier: "computer.x" } },
      options,
    ),
  ).toThrow("needs the app's icon");
});

// NU-14: the activity's colours and the app's icon come from the extension's
// asset catalogue, so they follow the system's appearance.

type Rgb = readonly [number, number, number];
type ColorEntry = {
  appearances?: { appearance: string; value: string }[];
  color: { components: Record<"red" | "green" | "blue", string> };
};

/** Width and height from a PNG's header. */
function pngSize(png: r<Buffer>) {
  expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/**
 * One pixel of a PNG the plugin wrote: 8-bit RGBA, every row unfiltered (the plugin
 * writes filter 0), so the rows are plain.
 */
function pixelAt(png: r<Buffer>, column: number, row: number) {
  const { width } = pngSize(png);
  const data: string[] = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString("latin1", at + 4, at + 8) === "IDAT")
      data.push(png.toString("latin1", at + 8, at + 8 + png.readUInt32BE(at)));
  }
  const raw = inflateSync(Buffer.from(data.join(""), "latin1"));
  const start = row * (width * 4 + 1);
  expect(raw[start]).toBe(0);
  return [...raw.subarray(start + 1 + column * 4, start + 5 + column * 4)];
}

/** Reads one colour set of the written catalogue: its light and its dark value. */
async function colorSet(widget: string, name: string) {
  const parsed = JSON.parse(
    await readFile(
      join(widget, `Assets.xcassets/${name}.colorset/Contents.json`),
      "utf8",
    ),
  ) as { colors: ColorEntry[] };
  const rgb = (entry: r<ColorEntry>): Rgb => [
    Number(entry.color.components.red),
    Number(entry.color.components.green),
    Number(entry.color.components.blue),
  ];
  const dark = parsed.colors.filter(
    (entry) => entry.appearances?.[0]?.value === "dark",
  );
  const light = parsed.colors.filter(
    (entry) => entry.appearances === undefined,
  );
  expect(light).toHaveLength(1);
  expect(dark).toHaveLength(1);
  expect(parsed.colors).toHaveLength(2);
  return { light: rgb(light[0]!), dark: rgb(dark[0]!) };
}

/** WCAG relative luminance and contrast ratio of two 8-bit sRGB colours. */
function contrast(a: Rgb, b: Rgb) {
  const luminance = ([red, green, blue]: Rgb) => {
    const linear = (value: number) => {
      const unit = value / 255;
      return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    };
    return (
      0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    );
  };
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

test("the extension's asset catalogue has the tint with a dark variant and the app's icon in light and dark", async () => {
  const project = await makeTempDir("telephone-computer-live-activity-");
  await writeProject(project);
  await prebuildIos(project, app);
  const widget = join(project, "ios/PairingCodeWidget");

  const tint = await colorSet(widget, "AppTint");
  const onTint = await colorSet(widget, "AppOnTint");
  // The tint is the neutral accent, near-black in light and near-white in dark (ui.md section 1.2,
  // C135), and neither it nor the text on it is the old teal.
  expect(tint).toEqual({ light: [0x17, 0x17, 0x17], dark: [0xed, 0xed, 0xed] });
  expect(onTint).toEqual({
    light: [0xff, 0xff, 0xff],
    dark: [0x0a, 0x0a, 0x0a],
  });
  const hexOf = (rgb: Rgb) =>
    `#${rgb.map((value) => value.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  for (const value of [tint.light, tint.dark, onTint.light, onTint.dark])
    expect(OLD_TEAL).not.toContain(hexOf(value));
  // The tint and the text on it are the design system's iOS `primary` and
  // `primaryForeground` in both appearances, so the activity cannot drift from the app.
  const channels = (hex: string): Rgb => [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
  expect(tint).toEqual({
    light: channels(COLOR_ROLES.accent.fill.ios.light),
    dark: channels(COLOR_ROLES.accent.fill.ios.dark),
  });
  expect(onTint).toEqual({
    light: channels(COLOR_ROLES.text.onAccent.ios.light),
    dark: channels(COLOR_ROLES.text.onAccent.ios.dark),
  });
  // Text on the tint reads in both appearances; the tint itself shows on the
  // black Dynamic Island and the dark Lock Screen as a glyph (3:1).
  expect(contrast(tint.light, onTint.light)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(tint.dark, onTint.dark)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(tint.dark, [0, 0, 0])).toBeGreaterThanOrEqual(3);

  // The app's icon: its light file as the universal image and its dark file for dark, each
  // at the size it is drawn (144 px, 48 pt at 3x), not the 1024 px file the app's build uses.
  const images = JSON.parse(
    await readFile(
      join(widget, "Assets.xcassets/AppMark.imageset/Contents.json"),
      "utf8",
    ),
  ) as {
    images: {
      filename: string;
      scale: string;
      appearances?: { value: string }[];
    }[];
  };
  expect(images.images.map((image) => image.filename)).toEqual([
    "AppMark.png",
    "AppMark-dark.png",
  ]);
  expect(images.images.map((image) => image.scale)).toEqual(["3x", "3x"]);
  expect(images.images[0]?.appearances).toBeUndefined();
  expect(images.images[1]?.appearances?.[0]?.value).toBe("dark");
  // The icons' own colours (the iOS icons fill the canvas): the light icon's page grey with a
  // black mark, the dark icon's near black with a light grey mark (scripts/brand-art.ts), so each
  // file is its own appearance's icon, shrunk.
  for (const [written, corner, ink] of [
    ["AppMark.png", [242, 242, 247, 255], [0, 0, 0, 255]],
    ["AppMark-dark.png", [28, 28, 30, 255], [229, 229, 234, 255]],
  ] as const) {
    const png = await readFile(
      join(widget, "Assets.xcassets/AppMark.imageset", written),
    );
    expect(pngSize(png)).toEqual({ width: 144, height: 144 });
    expect(png.length).toBeLessThan(10_000);
    expect(pixelAt(png, 0, 0)).toEqual([...corner]);
    expect(pixelAt(png, 143, 143)).toEqual([...corner]);
    // A point on the mark.
    expect(pixelAt(png, 50, 50)).toEqual([...ink]);
  }

  // The Xcode project compiles the catalogue into the extension, and into nothing else.
  const objects = parse(project);
  const extension = targetNamed(objects, "PairingCodeWidget");
  const [, resources] = extension.buildPhases.map(
    (phase: r<{ value: string }>) => phase.value,
  );
  expect(phaseFiles(objects, "PBXResourcesBuildPhase", resources)).toEqual([
    "Assets.xcassets",
  ]);
  const catalogue = Object.values(objects.PBXFileReference ?? {}).filter(
    (reference) =>
      typeof reference === "object" &&
      unquote(reference.path) === "Assets.xcassets",
  );
  expect(catalogue).toHaveLength(1);
  expect(unquote(catalogue[0]!.lastKnownFileType)).toBe("folder.assetcatalog");
  // A build without a dark icon still writes the light one alone.
  const lightOnly = await makeTempDir("telephone-computer-live-activity-");
  await writeProject(lightOnly);
  await prebuildIos(lightOnly, {
    ...app,
    ios: { ...app.ios, icon: lightIcon },
  });
  const only = JSON.parse(
    await readFile(
      join(
        lightOnly,
        "ios/PairingCodeWidget/Assets.xcassets/AppMark.imageset/Contents.json",
      ),
      "utf8",
    ),
  ) as { images: { filename: string }[] };
  expect(only.images.map((image) => image.filename)).toEqual(["AppMark.png"]);
});

test("the Live Activity follows the platform: text styles, catalogue colours, the app's icon, and a tap that opens the pairing screen", async () => {
  const source = await readFile(
    join(messenger, "plugins/pairing-widget/PairingCodeLiveActivity.swift"),
    "utf8",
  );
  // Text styles and scaled metrics, never fixed point sizes; no colour literals; no iPhone symbol.
  expect(source).not.toMatch(/\.font\(\.system\(size:/);
  expect(source).not.toMatch(/Color\(red:|UIColor\(|#colorLiteral/);
  expect(source).not.toContain('"iphone"');
  expect(source).toContain("@ScaledMetric");
  expect(source).toMatch(
    /\.font\(\.largeTitle\b|\.font\(\.system\(\.largeTitle/,
  );
  // Every catalogue name the Swift reads is one the plugin writes.
  const project = await makeTempDir("telephone-computer-live-activity-");
  await writeProject(project);
  await prebuildIos(project, app);
  for (const [, kind, name] of source.matchAll(/\b(Color|Image)\("(\w+)"\)/g)) {
    const directory =
      kind === "Color" ? `${name}.colorset` : `${name}.imageset`;
    expect(
      await readFile(
        join(
          project,
          "ios/PairingCodeWidget/Assets.xcassets",
          directory,
          "Contents.json",
        ),
        "utf8",
      ),
    ).toContain("universal");
  }
  expect(source).toContain('Color("AppTint")');
  expect(source).toContain('Image("AppMark")');
  // No widgetURL: a link would push a second WhatsApp screen once the app has moved on (linked,
  // importing, or a link started from Settings). A tap brings the app back where it was.
  expect(source).not.toContain(".widgetURL(");
});
