// Android: a change of the system's text size is handled by the running activity, not by recreating it. Without
// `fontScale` in the main activity's configChanges, Android destroys and recreates it when the person changes the
// text size, and the app comes back on its first screen: the person loses the page they were on (found in the
// UL-64 art director check). React Native listens for the configuration change itself and tells the app the new
// font scale (the dimensions' change), so every text is laid out again in place, as iOS's are.
const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

const ATTRIBUTE = "android:configChanges";
const CHANGE = "fontScale";

module.exports = function withAndroidFontScale(config) {
  return withAndroidManifest(config, (modConfig) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(
      modConfig.modResults,
    );
    const changes = (activity.$[ATTRIBUTE] ?? "")
      .split("|")
      .filter((change) => change !== "");
    if (!changes.includes(CHANGE)) changes.push(CHANGE);
    activity.$[ATTRIBUTE] = changes.join("|");
    return modConfig;
  });
};
