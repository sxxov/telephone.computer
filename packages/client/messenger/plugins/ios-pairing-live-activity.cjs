// The WhatsApp pairing code in a Live Activity (plan064 M11, C127).
//
// A Live Activity needs a widget extension target next to the app, and the
// generated ios/ is ignored, so every prebuild rebuilds the target here:
//   - ios/PairingCodeWidget/ gets the extension's Swift sources
//     (plugins/pairing-widget/), the attributes type the app module also
//     compiles (modules/connector-runtime/ios/PairingCodeAttributes.swift),
//     its Info.plist, its entitlements file and its asset catalogue: the tint
//     colours with a dark variant each, and the app's icon in light and dark
//     (NU-14);
//   - the Xcode project gets the PairingCodeWidget app-extension target, its
//     sources, asset catalogue, system frameworks and build settings, and the
//     app embeds it;
//   - the app's Info.plist says it supports Live Activities;
//   - EAS is told the extension's bundle id and entitlements, so it creates a
//     provisioning profile for it.
// `deploymentTarget` is the app's iOS deployment target; the extension uses it.
const { copyFile, mkdir, readFile, writeFile } = require("node:fs/promises");
const { join, resolve } = require("node:path");
const {
  withDangerousMod,
  withInfoPlist,
  withXcodeProject,
} = require("expo/config-plugins");
const { resizePng } = require("./pairing-widget/resize-png.cjs");

const TARGET = "PairingCodeWidget";
const WIDGET_SOURCES = join(__dirname, "pairing-widget");
const SHARED_SOURCE = join(
  __dirname,
  "../modules/connector-runtime/ios/PairingCodeAttributes.swift",
);
const SWIFT_FILES = ["PairingCodeLiveActivity.swift"];
const SHARED_FILE = "PairingCodeAttributes.swift";
// Not named Info.plist: Expo finds the app's Info.plist by globbing
// ios/*/Info.plist and taking the shortest path, so a second Info.plist there
// could be mistaken for the app's on a prebuild that does not start clean.
const INFO_PLIST = `${TARGET}-Info.plist`;
const ENTITLEMENTS = `${TARGET}.entitlements`;
const ASSETS = "Assets.xcassets";
// The app's icon is drawn at 24 pt, up to about 43 pt at the largest Dynamic
// Type size: 144 px covers 48 pt at 3x, so the catalogue holds the icon at that
// size instead of the 1024 px file the app's own build uses.
const MARK_PIXELS = 144;
// Frameworks the extension uses. ActivityKit comes with SwiftUI's imports.
const FRAMEWORKS = ["WidgetKit.framework", "SwiftUI.framework"];

const INFO_PLIST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Written by plugins/ios-pairing-live-activity.cjs. -->
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key>
  <string>telephone.computer</string>
  <key>CFBundleExecutable</key>
  <string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key>
  <string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key>
  <string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key>
  <string>$(MARKETING_VERSION)</string>
  <key>CFBundleVersion</key>
  <string>$(CURRENT_PROJECT_VERSION)</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key>
    <string>com.apple.widgetkit-extension</string>
  </dict>
</dict>
</plist>
`;

// A Live Activity needs no capability of its own, so the file is empty. It is
// still written and referenced, so a capability added later (an app group, for
// example) is one entry here and in the EAS extension list below.
const ENTITLEMENTS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Written by plugins/ios-pairing-live-activity.cjs. -->
<plist version="1.0">
<dict/>
</plist>
`;

// The Live Activity's colours, by the names the Swift sources read (NU-14).
// Each has a light and a dark value, so the activity follows the system's
// appearance: the app's accent and the colour of the text on it. They are the
// iOS `primary` and `primaryForeground` design tokens
// (src/ui/theme/tokens.ts, NU-01); a test holds them equal, so change them
// there first. The dark tint is lighter, so it stays visible on the dark Lock
// Screen and the black island; 4.5:1 holds for text on the tint in both
// appearances.
const COLORS = {
  AppTint: { light: [0x17, 0x17, 0x17], dark: [0xed, 0xed, 0xed] },
  AppOnTint: { light: [0xff, 0xff, 0xff], dark: [0x0a, 0x0a, 0x0a] },
};

const hex = (value) => `0x${value.toString(16).toUpperCase().padStart(2, "0")}`;

function colorEntry(rgb, dark) {
  const [red, green, blue] = rgb.map(hex);
  return {
    ...(dark
      ? { appearances: [{ appearance: "luminosity", value: "dark" }] }
      : {}),
    color: {
      "color-space": "srgb",
      components: { red, green, blue, alpha: "1.000" },
    },
    idiom: "universal",
  };
}

const CATALOG_INFO = { author: "xcode", version: 1 };

function colorSet(values) {
  return {
    colors: [colorEntry(values.light, false), colorEntry(values.dark, true)],
    info: CATALOG_INFO,
  };
}

// The icon the app's own build uses, light and dark, so the activity shows the
// app's icon instead of a symbol. Paths are relative to the project root, as
// in the app config; the dark icon is optional.
function appIcons(config) {
  const ios = config.ios?.icon;
  const light = typeof ios === "string" ? ios : (ios?.light ?? config.icon);
  if (typeof light !== "string" || light === "")
    throw new Error("The Live Activity needs the app's icon");
  const dark = typeof ios === "object" ? ios?.dark : undefined;
  return { light, dark: typeof dark === "string" ? dark : undefined };
}

function imageSet(hasDark) {
  return {
    images: [
      { filename: "AppMark.png", idiom: "universal", scale: "3x" },
      ...(hasDark
        ? [
            {
              appearances: [{ appearance: "luminosity", value: "dark" }],
              filename: "AppMark-dark.png",
              idiom: "universal",
              scale: "3x",
            },
          ]
        : []),
    ],
    info: CATALOG_INFO,
  };
}

async function writeJson(path, value) {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function writeAssets(directory, projectRoot, icons) {
  const catalog = join(directory, ASSETS);
  await mkdir(catalog, { recursive: true });
  await writeJson(join(catalog, "Contents.json"), { info: CATALOG_INFO });
  for (const [name, values] of Object.entries(COLORS)) {
    const set = join(catalog, `${name}.colorset`);
    await mkdir(set, { recursive: true });
    await writeJson(join(set, "Contents.json"), colorSet(values));
  }
  const marks = join(catalog, "AppMark.imageset");
  await mkdir(marks, { recursive: true });
  await writeJson(
    join(marks, "Contents.json"),
    imageSet(icons.dark !== undefined),
  );
  const written = { light: "AppMark.png", dark: "AppMark-dark.png" };
  for (const [appearance, file] of Object.entries(written)) {
    if (icons[appearance] === undefined) continue;
    const icon = await readFile(resolve(projectRoot, icons[appearance]));
    await writeFile(join(marks, file), resizePng(icon, MARK_PIXELS));
  }
}

function bundleIdentifier(config) {
  const id = config.ios?.bundleIdentifier;
  if (typeof id !== "string" || id === "")
    throw new Error("The Live Activity needs ios.bundleIdentifier");
  return `${id}.${TARGET}`;
}

function withWidgetFiles(config) {
  const icons = appIcons(config);
  return withDangerousMod(config, [
    "ios",
    async (modConfig) => {
      const directory = join(modConfig.modRequest.platformProjectRoot, TARGET);
      await mkdir(directory, { recursive: true });
      await writeAssets(directory, modConfig.modRequest.projectRoot, icons);
      await writeFile(join(directory, INFO_PLIST), INFO_PLIST_XML);
      await writeFile(join(directory, ENTITLEMENTS), ENTITLEMENTS_XML);
      for (const file of SWIFT_FILES)
        await copyFile(join(WIDGET_SOURCES, file), join(directory, file));
      await copyFile(SHARED_SOURCE, join(directory, SHARED_FILE));
      return modConfig;
    },
  ]);
}

function withLiveActivitiesInfoPlist(config) {
  return withInfoPlist(config, (modConfig) => {
    modConfig.modResults.NSSupportsLiveActivities = true;
    return modConfig;
  });
}

// The build settings Xcode's own widget extension template writes, for the
// extension's Debug and Release configurations.
function extensionSettings(config, deploymentTarget) {
  return {
    APPLICATION_EXTENSION_API_ONLY: "YES",
    CLANG_ENABLE_MODULES: "YES",
    CODE_SIGN_ENTITLEMENTS: `"${TARGET}/${ENTITLEMENTS}"`,
    CODE_SIGN_STYLE: "Automatic",
    CURRENT_PROJECT_VERSION: `"${config.ios?.buildNumber ?? "1"}"`,
    GENERATE_INFOPLIST_FILE: "NO",
    INFOPLIST_FILE: `"${TARGET}/${INFO_PLIST}"`,
    IPHONEOS_DEPLOYMENT_TARGET: deploymentTarget,
    MARKETING_VERSION: `"${config.version ?? "1.0.0"}"`,
    PRODUCT_BUNDLE_IDENTIFIER: `"${bundleIdentifier(config)}"`,
    SWIFT_EMIT_LOC_STRINGS: "YES",
    SWIFT_VERSION: "5.0",
    TARGETED_DEVICE_FAMILY: '"1"',
  };
}

// The app builds and embeds the extension: a target dependency (the xcode
// library adds one only when the project already has the dependency sections,
// which Expo's template lacks) and the embed phase addTarget wrote.
function addTargetDependency(project, target) {
  const objects = project.hash.project.objects;
  objects.PBXTargetDependency ??= {};
  objects.PBXContainerItemProxy ??= {};
  project.addTargetDependency(project.getFirstTarget().uuid, [target.uuid]);
}

// The xcode library writes the text "undefined" for the attributes it cannot
// infer; Xcode's own files never carry them.
function dropUndefinedAttributes(project) {
  const references = project.pbxFileReferenceSection();
  for (const reference of Object.values(references)) {
    if (typeof reference !== "object") continue;
    for (const [attribute, value] of Object.entries(reference))
      if (value === undefined || value === "undefined")
        delete reference[attribute];
  }
}

// The library also gives every group file a build file, and types the
// entitlements file "unknown". Type it, and drop the build files of the two
// files no build phase may copy. The asset catalogue keeps its build file: the
// Resources phase copies it.
function tidyGroupFiles(project, group) {
  const references = project.pbxFileReferenceSection();
  const buildFiles = project.pbxBuildFileSection();
  const notCompiled = new Set();
  for (const child of group.pbxGroup.children) {
    if (child.comment === ENTITLEMENTS)
      references[child.value].lastKnownFileType = "text.plist.entitlements";
    if (child.comment === INFO_PLIST || child.comment === ENTITLEMENTS)
      notCompiled.add(child.value);
  }
  for (const key of Object.keys(buildFiles)) {
    if (!notCompiled.has(buildFiles[key]?.fileRef)) continue;
    delete buildFiles[key];
    delete buildFiles[`${key}_comment`];
  }
}

function addExtensionTarget(project, config, deploymentTarget) {
  const target = project.addTarget(
    TARGET,
    "app_extension",
    TARGET,
    bundleIdentifier(config),
  );
  const group = project.addPbxGroup(
    [...SWIFT_FILES, SHARED_FILE, INFO_PLIST, ENTITLEMENTS, ASSETS],
    TARGET,
    TARGET,
  );
  project.addToPbxGroup(
    group.uuid,
    project.getFirstProject().firstProject.mainGroup,
  );
  tidyGroupFiles(project, group);
  project.addBuildPhase(
    [...SWIFT_FILES, SHARED_FILE],
    "PBXSourcesBuildPhase",
    "Sources",
    target.uuid,
  );
  project.addBuildPhase(
    [ASSETS],
    "PBXResourcesBuildPhase",
    "Resources",
    target.uuid,
  );
  project.addBuildPhase(
    [],
    "PBXFrameworksBuildPhase",
    "Frameworks",
    target.uuid,
  );
  for (const framework of FRAMEWORKS)
    project.addFramework(framework, { target: target.uuid });
  addTargetDependency(project, target);
  dropUndefinedAttributes(project);
  const configurations = project.pbxXCBuildConfigurationSection();
  for (const key of Object.keys(configurations)) {
    const settings = configurations[key].buildSettings;
    if (settings?.PRODUCT_NAME === `"${TARGET}"`)
      Object.assign(settings, extensionSettings(config, deploymentTarget));
  }
}

// The xcode library names a target it adds with quotes and reads one back from
// the file the same way, so a lookup by the bare name finds neither.
function hasExtensionTarget(project) {
  return Object.entries(project.pbxNativeTargetSection()).some(
    ([key, target]) =>
      !key.endsWith("_comment") &&
      String(target.name).replaceAll('"', "") === TARGET,
  );
}

function withExtensionTarget(config, deploymentTarget) {
  return withXcodeProject(config, (modConfig) => {
    const project = modConfig.modResults;
    // A second prebuild over the same project adds nothing twice.
    if (!hasExtensionTarget(project))
      addExtensionTarget(project, modConfig, deploymentTarget);
    return modConfig;
  });
}

// EAS creates the extension's provisioning profile from this list.
function withEasExtension(config) {
  const eas = config.extra?.eas ?? {};
  const ios = eas.build?.experimental?.ios ?? {};
  const others = (ios.appExtensions ?? []).filter(
    (extension) => extension.targetName !== TARGET,
  );
  return {
    ...config,
    extra: {
      ...config.extra,
      eas: {
        ...eas,
        build: {
          ...eas.build,
          experimental: {
            ...eas.build?.experimental,
            ios: {
              ...ios,
              appExtensions: [
                ...others,
                {
                  targetName: TARGET,
                  bundleIdentifier: bundleIdentifier(config),
                  entitlements: {},
                },
              ],
            },
          },
        },
      },
    },
  };
}

module.exports = function withPairingLiveActivity(config, options = {}) {
  const deploymentTarget = options.deploymentTarget;
  if (typeof deploymentTarget !== "string" || deploymentTarget === "")
    throw new Error("The Live Activity plugin needs a deploymentTarget");
  return withExtensionTarget(
    withWidgetFiles(withLiveActivitiesInfoPlist(withEasExtension(config))),
    deploymentTarget,
  );
};
