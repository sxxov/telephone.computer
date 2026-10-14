// End-to-end builds talk to a local API over plain HTTP on this machine
// (EXPO_PUBLIC_CONTROL_URL=http://127.0.0.1:<port>, the app's only allowed
// HTTP origin; on an emulator through `adb reverse`). Android refuses
// cleartext HTTP in release builds, so for such a build this permits it for
// the loopback names only. A build whose control URL is HTTPS is unchanged.
const { mkdir, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
} = require("expo/config-plugins");

const CONFIG = "network_security_config";
const CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by plugins/android-loopback-http.cjs: cleartext only to this device's loopback, for a local API. -->
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">127.0.0.1</domain>
    <domain includeSubdomains="false">localhost</domain>
  </domain-config>
</network-security-config>
`;

/** Whether the configured control URL is plain HTTP on this machine. */
function loopbackHttp(configured) {
  if (configured === undefined || configured === "") return false;
  const url = new URL(configured);
  return (
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost")
  );
}

module.exports = function withAndroidLoopbackHttp(config) {
  if (!loopbackHttp(process.env.EXPO_PUBLIC_CONTROL_URL)) return config;
  const withConfig = withDangerousMod(config, [
    "android",
    async (modConfig) => {
      const resources = await AndroidConfig.Paths.getResourceFolderAsync(
        modConfig.modRequest.projectRoot,
      );
      await mkdir(join(resources, "xml"), { recursive: true });
      await writeFile(join(resources, "xml", `${CONFIG}.xml`), CONFIG_XML);
      return modConfig;
    },
  ]);
  return withAndroidManifest(withConfig, (modConfig) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(
      modConfig.modResults,
    );
    application.$["android:networkSecurityConfig"] = `@xml/${CONFIG}`;
    return modConfig;
  });
};
