// Android push through FCM (plan064 M0, C110, C119).
//
// With `googleServicesFile` (TELEPHONE_GOOGLE_SERVICES_JSON: the path of the
// owner's google-services.json in .secrets/) the build copies that file into
// the generated, ignored android/app and applies Google's services Gradle
// plugin, which turns it into the resources FirebaseApp starts from. The file
// is only copied, never read or printed. Without it the app builds without
// FCM and reads no push token.
//
// `work` (TELEPHONE_PUSH_WORK) picks how a push starts its work, for M0's
// comparison: a `short-service` foreground service (the default), a
// `remote-messaging` one, or `expedited-work`.
//
// The app's deep link scheme is recorded too, so tapping a notification opens
// its chat at `<scheme>://chats/<chatKey>?network=<network>` (M4b).
const { copyFile } = require("node:fs/promises");
const { join, resolve } = require("node:path");
const {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withProjectBuildGradle,
} = require("expo/config-plugins");

// Checked on Google Maven, 2026-10-14.
const GOOGLE_SERVICES_CLASSPATH = "com.google.gms:google-services:4.5.0";
const GOOGLE_SERVICES_PLUGIN = "com.google.gms.google-services";
const WORK = ["short-service", "remote-messaging", "expedited-work"];
const WORK_METADATA = "computer.telephone.push.work";
const SCHEME_METADATA = "computer.telephone.push.scheme";
const FETCH_SERVICE = "computer.telephone.connectors.push.PushFetchService";
const REMOTE_MESSAGING_PERMISSION =
  "android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING";

function withGoogleServices(config, file) {
  const copied = withDangerousMod(config, [
    "android",
    async (modConfig) => {
      const { projectRoot, platformProjectRoot } = modConfig.modRequest;
      await copyFile(
        resolve(projectRoot, file),
        join(platformProjectRoot, "app", "google-services.json"),
      );
      return modConfig;
    },
  ]);
  const classpath = withProjectBuildGradle(copied, (modConfig) => {
    const contents = modConfig.modResults.contents;
    if (contents.includes("com.google.gms:google-services")) return modConfig;
    const added = contents.replace(
      /buildscript\s*\{[\s\S]*?dependencies\s*\{/,
      (block) => `${block}\n    classpath("${GOOGLE_SERVICES_CLASSPATH}")`,
    );
    if (added === contents)
      throw new Error("android/build.gradle has no buildscript dependencies");
    modConfig.modResults.contents = added;
    return modConfig;
  });
  return withAppBuildGradle(classpath, (modConfig) => {
    const contents = modConfig.modResults.contents;
    if (!contents.includes(GOOGLE_SERVICES_PLUGIN))
      modConfig.modResults.contents = `${contents}\napply plugin: "${GOOGLE_SERVICES_PLUGIN}"\n`;
    return modConfig;
  });
}

function withPushWork(config, work) {
  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults;
    const application =
      AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(
      application,
      WORK_METADATA,
      work,
    );
    const scheme = Array.isArray(config.scheme)
      ? config.scheme[0]
      : config.scheme;
    if (typeof scheme === "string" && scheme !== "")
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(
        application,
        SCHEME_METADATA,
        scheme,
      );
    if (work !== "remote-messaging") return modConfig;
    AndroidConfig.Manifest.ensureToolsAvailable(manifest);
    const permissions = manifest.manifest["uses-permission"] ?? [];
    if (
      !permissions.some(
        (item) => item.$["android:name"] === REMOTE_MESSAGING_PERMISSION,
      )
    )
      permissions.push({ $: { "android:name": REMOTE_MESSAGING_PERMISSION } });
    manifest.manifest["uses-permission"] = permissions;
    const services = (application.service ?? []).filter(
      (item) => item.$["android:name"] !== FETCH_SERVICE,
    );
    services.push({
      $: {
        "android:name": FETCH_SERVICE,
        "android:foregroundServiceType": "remoteMessaging",
        "tools:replace": "android:foregroundServiceType",
      },
    });
    application.service = services;
    return modConfig;
  });
}

module.exports = function withAndroidPush(config, options = {}) {
  const work = options.work || "short-service";
  if (!WORK.includes(work))
    throw new Error(`TELEPHONE_PUSH_WORK must be one of ${WORK.join(", ")}`);
  const withWork = withPushWork(config, work);
  return options.googleServicesFile
    ? withGoogleServices(withWork, options.googleServicesFile)
    : withWork;
};
