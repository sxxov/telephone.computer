import { expect, test } from "bun:test";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTempDir } from "../../support/tmp";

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

const app = {
  name: "telephone.computer",
  slug: "telephone-computer",
  version: "0.1.0",
  ios: { bundleIdentifier: "computer.telephone.messenger" },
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
  expect(configuredEntry("android-whatsapp-queries")).toBeDefined();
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

test("the plugin refuses a build with no bundle id or no deployment target", async () => {
  const { plugin, options } = await configuredPlugin();
  expect(() => plugin(app, {})).toThrow("needs a deploymentTarget");
  expect(() => plugin({ name: "x", slug: "x" }, options)).toThrow(
    "needs ios.bundleIdentifier",
  );
});
