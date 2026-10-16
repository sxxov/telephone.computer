// Lets the app see WhatsApp on Android 11+ (plan064 M11): package visibility
// hides other apps unless the manifest names them. The "Open WhatsApp" call
// resolves WhatsApp's launch intent, which opens the app and nothing inside it.
// The pairing activity itself is declared by the connector-runtime module's own
// manifest, which Gradle merges into the app's.
const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

const WHATSAPP = "com.whatsapp";

function names(entry) {
  return (entry.package ?? []).some(
    (item) => item.$["android:name"] === WHATSAPP,
  );
}

module.exports = function withAndroidWhatsAppQueries(config) {
  return withAndroidManifest(config, (modConfig) => {
    // Fails early when the manifest has no application element.
    AndroidConfig.Manifest.getMainApplicationOrThrow(modConfig.modResults);
    const manifest = modConfig.modResults.manifest;
    const queries = manifest.queries ?? [{}];
    if (!queries.some(names)) {
      const first = queries[0];
      first.package = [
        ...(first.package ?? []),
        { $: { "android:name": WHATSAPP } },
      ];
    }
    manifest.queries = queries;
    return modConfig;
  });
};
