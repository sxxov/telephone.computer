import { expect, test } from "bun:test";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTempDir } from "../../support/tmp";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const messenger = join(root, "packages/client/messenger/");
// The pbxproj, Info.plist and AppDelegate (Expo 57's template) that `expo prebuild` writes for this app.
const fixture = join(root, "tests/fixtures/expo-ios-app");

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

const appConfig = (await import(join(messenger, "app.config.ts"))) as {
  default: ExpoConfig;
};

/** The app's configured scene plugin. */
async function configuredPlugin() {
  const entry = appConfig.default.plugins?.find(
    (plugin: unknown) =>
      typeof plugin === "string" && plugin.includes("ios-scene-life-cycle"),
  );
  if (typeof entry !== "string")
    throw new Error("Scene life cycle plugin not configured");
  const loaded = (await import(join(messenger, entry))) as {
    default: (config: r<ExpoConfig>) => ExpoConfig;
  };
  return loaded.default;
}

async function writeProject(project: string, appDelegate?: string) {
  const app = join(project, "ios/telephonecomputer");
  await mkdir(join(project, "ios/telephonecomputer.xcodeproj"), {
    recursive: true,
  });
  await mkdir(app, { recursive: true });
  await copyFile(
    join(fixture, "project.pbxproj"),
    join(project, "ios/telephonecomputer.xcodeproj/project.pbxproj"),
  );
  await copyFile(join(fixture, "Info.plist"), join(app, "Info.plist"));
  if (appDelegate === undefined)
    await copyFile(
      join(fixture, "AppDelegate.swift"),
      join(app, "AppDelegate.swift"),
    );
  else await writeFile(join(app, "AppDelegate.swift"), appDelegate);
}

/** Runs the plugin over the project as `expo prebuild` does; returns the files it leaves. */
async function prebuildIos(project: string) {
  const plugin = await configuredPlugin();
  await configPlugins.compileModsAsync(
    plugin({
      name: "telephone.computer",
      slug: "telephone-computer",
      ios: { bundleIdentifier: "computer.telephone.messenger" },
    }),
    {
      projectRoot: project,
      platforms: ["ios"],
      assertMissingModProviders: false,
    },
  );
  const app = join(project, "ios/telephonecomputer");
  return {
    appDelegate: await readFile(join(app, "AppDelegate.swift"), "utf8"),
    infoPlist: await readFile(join(app, "Info.plist"), "utf8"),
  };
}

test("React Native starts in a window scene, which the iOS 27 SDK requires", async () => {
  const project = await makeTempDir("telephone-computer-scene-");
  try {
    await writeProject(project);
    const { appDelegate, infoPlist } = await prebuildIos(project);
    expect(infoPlist).toContain("<key>UIApplicationSceneManifest</key>");
    expect(infoPlist).toContain(
      "<key>UIWindowSceneSessionRoleApplication</key>",
    );
    expect(infoPlist).toContain(
      "<string>$(PRODUCT_MODULE_NAME).SceneDelegate</string>",
    );
    expect(appDelegate).toContain(
      "class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {",
    );
    expect(appDelegate).toContain(
      "class SceneDelegate: ExpoAppSceneDelegate {}",
    );
    // The app delegate makes no window and starts nothing: the scene delegate does both.
    expect(appDelegate).not.toContain("UIWindow(frame:");
    expect(appDelegate).not.toContain("factory.startReactNative(");
    expect(appDelegate).toContain("reactNativeFactory = factory");
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("a second prebuild over the same project changes nothing", async () => {
  const project = await makeTempDir("telephone-computer-scene-");
  try {
    await writeProject(project);
    const first = await prebuildIos(project);
    const second = await prebuildIos(project);
    expect(second).toEqual(first);
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("an AppDelegate template without the window start fails the prebuild", async () => {
  const project = await makeTempDir("telephone-computer-scene-");
  try {
    const template = await readFile(join(fixture, "AppDelegate.swift"), "utf8");
    await writeProject(
      project,
      template.replace("window = UIWindow(frame: UIScreen.main.bounds)", ""),
    );
    await expect(prebuildIos(project)).rejects.toThrow(
      "the AppDelegate template changed",
    );
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
