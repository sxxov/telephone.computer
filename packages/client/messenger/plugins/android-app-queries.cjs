// Lets the app ask whether Instagram and Messenger are installed on Android 11+
// (plan064 NU-10): package visibility makes `Linking.canOpenURL` answer false for
// a scheme the manifest does not name. Open in app asks it before it opens the
// app's launch scheme, so "not installed" is the system's answer and not an
// error message read out of React Native. iOS names the same schemes in
// `LSApplicationQueriesSchemes` (app.config.ts). The schemes are the plugin's
// props, so the two platforms list the same ones.
const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

const VIEW = "android.intent.action.VIEW";

/** Whether a `<queries>` intent entry is the one that views this scheme. */
function viewsScheme(entry, scheme) {
  return (entry.intent ?? []).some(
    (intent) =>
      (intent.action ?? []).some(
        (action) => action.$["android:name"] === VIEW,
      ) &&
      (intent.data ?? []).some((data) => data.$["android:scheme"] === scheme),
  );
}

module.exports = function withAndroidAppQueries(config, props) {
  return withAndroidManifest(config, (modConfig) => {
    // Fails early when the manifest has no application element.
    AndroidConfig.Manifest.getMainApplicationOrThrow(modConfig.modResults);
    const manifest = modConfig.modResults.manifest;
    const queries = manifest.queries ?? [{}];
    for (const scheme of props.schemes) {
      if (queries.some((entry) => viewsScheme(entry, scheme))) continue;
      const first = queries[0];
      first.intent = [
        ...(first.intent ?? []),
        {
          action: [{ $: { "android:name": VIEW } }],
          data: [{ $: { "android:scheme": scheme } }],
        },
      ];
    }
    manifest.queries = queries;
    return modConfig;
  });
};
