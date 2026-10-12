// Source maps and debug symbols are not uploaded to Sentry until the owner
// supplies the org, project and SENTRY_AUTH_TOKEN (C111). Building with
// SENTRY_DISABLE_AUTO_UPLOAD=false turns the upload back on.
const { readFile, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { withAppBuildGradle, withDangerousMod } = require("expo/config-plugins");

const IOS_UPLOAD_OFF =
  'export SENTRY_DISABLE_AUTO_UPLOAD="${SENTRY_DISABLE_AUTO_UPLOAD:-true}"';
const ANDROID_UPLOAD_OFF = `
// telephone.computer: Sentry upload stays off unless SENTRY_DISABLE_AUTO_UPLOAD=false (C111).
project.ext.shouldSentryAutoUploadGeneral = { -> System.getenv('SENTRY_DISABLE_AUTO_UPLOAD') == 'false' }
`;

module.exports = function withSentryUploadOff(config) {
  const ios = withDangerousMod(config, [
    "ios",
    async (modConfig) => {
      // Xcode build phases, Sentry's included, source this file first.
      const file = join(modConfig.modRequest.platformProjectRoot, ".xcode.env");
      const text = await readFile(file, "utf8");
      if (!text.includes("SENTRY_DISABLE_AUTO_UPLOAD"))
        await writeFile(file, `${text.trimEnd()}\n${IOS_UPLOAD_OFF}\n`);
      return modConfig;
    },
  ]);
  return withAppBuildGradle(ios, (modConfig) => {
    if (!modConfig.modResults.contents.includes(ANDROID_UPLOAD_OFF))
      modConfig.modResults.contents += ANDROID_UPLOAD_OFF;
    return modConfig;
  });
};
