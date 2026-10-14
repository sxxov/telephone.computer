// The app's files never leave an Android phone through its backup paths
// (C102): no cloud backup and no device-to-device transfer. allowBackup="false"
// stops cloud backup, but from Android 12 a device transfer still copies the
// app's files unless its data extraction rules exclude them.
const { mkdir, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
} = require("expo/config-plugins");

const RULES = "data_extraction_rules";
// Every storage domain the rules name, the device-protected ones included.
const DOMAINS = [
  "root",
  "file",
  "database",
  "sharedpref",
  "external",
  "device_root",
  "device_file",
  "device_database",
  "device_sharedpref",
];
const excludeAll = DOMAINS.map(
  (domain) => `    <exclude domain="${domain}" path="." />`,
).join("\n");
const RULES_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by plugins/android-no-backup.cjs: nothing is backed up or transferred (C102). -->
<data-extraction-rules>
  <cloud-backup>
${excludeAll}
  </cloud-backup>
  <device-transfer>
${excludeAll}
  </device-transfer>
</data-extraction-rules>
`;

module.exports = function withAndroidNoBackup(config) {
  // Expo's own manifest step writes allowBackup from this field, so either
  // order of the two manifest steps leaves it false.
  config.android = { ...config.android, allowBackup: false };
  const withRules = withDangerousMod(config, [
    "android",
    async (modConfig) => {
      const resources = await AndroidConfig.Paths.getResourceFolderAsync(
        modConfig.modRequest.projectRoot,
      );
      await mkdir(join(resources, "xml"), { recursive: true });
      await writeFile(join(resources, "xml", `${RULES}.xml`), RULES_XML);
      return modConfig;
    },
  ]);
  return withAndroidManifest(withRules, (modConfig) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(
      modConfig.modResults,
    );
    application.$["android:allowBackup"] = "false";
    application.$["android:dataExtractionRules"] = `@xml/${RULES}`;
    return modConfig;
  });
};
