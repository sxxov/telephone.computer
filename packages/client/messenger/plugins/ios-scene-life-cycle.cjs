// iOS 27's SDK refuses to launch an app that has not adopted the UIScene life cycle ("UIScene life cycle is
// required for apps built with this SDK"; the app exits with SIGTRAP before its first frame). Expo 57 ships the
// scene delegate (ExpoAppSceneDelegate, in the expo package) but its prebuild template still starts React Native
// from the app delegate. This plugin moves the start into a scene:
// - Info.plist declares one window scene whose delegate is the app's SceneDelegate;
// - AppDelegate provides its React Native factory to that scene delegate (ExpoReactNativeFactoryProvider) and no
//   longer makes a window of its own; the scene delegate makes the window from the scene and starts React Native in it.
// A template whose AppDelegate no longer has the lines this edits fails the prebuild, so a change is seen.
const { withAppDelegate, withInfoPlist } = require("expo/config-plugins");

const SCENE_DELEGATE = "$(PRODUCT_MODULE_NAME).SceneDelegate";
const CLASS_LINE = "class AppDelegate: ExpoAppDelegate {";
const PROVIDER_LINE =
  "class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {";
// The template's window start, which the scene delegate now does.
const WINDOW_START =
  /\n#if os\(iOS\) \|\| os\(tvOS\)\n\s*window = UIWindow\(frame: UIScreen\.main\.bounds\)\n\s*factory\.startReactNative\([^)]*\)\n#endif\n/;
const SCENE_CLASS = `
// The window scene's delegate (plugins/ios-scene-life-cycle.cjs): Expo's, which makes the window and starts React
// Native in it. A subclass in the app's module, so Info.plist names it and the linker keeps it.
class SceneDelegate: ExpoAppSceneDelegate {}
`;

/** The AppDelegate source with React Native started by the scene delegate. */
function adoptSceneLifeCycle(source) {
  if (source.includes(PROVIDER_LINE)) return source;
  if (!source.includes(CLASS_LINE) || !WINDOW_START.test(source))
    throw new Error(
      "ios-scene-life-cycle: the AppDelegate template changed; update the plugin",
    );
  return `${source.replace(CLASS_LINE, PROVIDER_LINE).replace(WINDOW_START, "")}${SCENE_CLASS}`;
}

module.exports = function withIosSceneLifeCycle(config) {
  const withManifest = withInfoPlist(config, (modConfig) => {
    modConfig.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: "Default Configuration",
            UISceneDelegateClassName: SCENE_DELEGATE,
          },
        ],
      },
    };
    return modConfig;
  });
  return withAppDelegate(withManifest, (modConfig) => {
    if (modConfig.modResults.language !== "swift")
      throw new Error("ios-scene-life-cycle: expected a Swift AppDelegate");
    modConfig.modResults.contents = adoptSceneLifeCycle(
      modConfig.modResults.contents,
    );
    return modConfig;
  });
};
