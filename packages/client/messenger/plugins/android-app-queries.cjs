// The apps this app may see on Android 11+ (plan064 M11, NU-10): package
// visibility hides other apps unless the manifest's <queries> names them.
// - `packages`: apps whose launch intent the app resolves. "Open WhatsApp" (the
//   pairing code's window and chat settings) opens WhatsApp's launch intent,
//   which opens the app and nothing inside it. The pairing activity itself is
//   declared by the connector-runtime module's own manifest, which Gradle merges
//   into the app's.
// - `schemes`: URL schemes `Linking.canOpenURL` is asked about. Open in app asks
//   it for Instagram and Messenger before it opens their launch scheme, so "not
//   installed" is the system's answer and not an error message read out of
//   React Native. iOS names the same schemes in `LSApplicationQueriesSchemes`
//   (app.config.ts).
// One plugin declares every app that can be queried; the lists are its props.
const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

const VIEW = "android.intent.action.VIEW";

/** Whether a `<queries>` entry names this package. */
function namesPackage(entry, name) {
  return (entry.package ?? []).some((item) => item.$["android:name"] === name);
}

/** Whether a `<queries>` entry is the intent that views this scheme. */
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
    const first = queries[0];
    for (const name of props.packages) {
      if (queries.some((entry) => namesPackage(entry, name))) continue;
      first.package = [
        ...(first.package ?? []),
        { $: { "android:name": name } },
      ];
    }
    for (const scheme of props.schemes) {
      if (queries.some((entry) => viewsScheme(entry, scheme))) continue;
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
