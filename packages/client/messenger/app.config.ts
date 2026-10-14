import { withSentry } from "@sentry/react-native/expo.js";
import type { ExpoConfig } from "expo/config";

const config = {
  name: "telephone.computer",
  slug: "telephone-computer",
  version: "0.1.0",
  scheme: "telephone-computer",
  orientation: "portrait",
  platforms: ["ios", "android"],
  ios: {
    supportsTablet: false,
    bundleIdentifier: "computer.telephone.messenger",
  },
  android: { package: "computer.telephone.messenger" },
  plugins: [
    "expo-router",
    [
      "expo-build-properties",
      {
        ios: { deploymentTarget: "26.0" },
        android: {
          // The Go connector runtime is bound for these ABIs only (build-mobile.sh):
          // phones and the x86_64 emulator.
          buildArchs: ["arm64-v8a", "x86_64"],
          extraMavenRepos: [
            new URL("../../../.build/connector/maven/", import.meta.url).href,
          ],
        },
      },
    ],
    // Keeps Sentry's source map and debug symbol upload off (C111).
    "./plugins/sentry-upload-off.cjs",
    // Android: no cloud backup and no device transfer of the app's files (C102).
    "./plugins/android-no-backup.cjs",
    // Android: an end-to-end build may reach a local API over HTTP on loopback (M5).
    "./plugins/android-loopback-http.cjs",
    // Android: FCM push (M0). The google-services.json path is read at build time
    // and the file is copied into the generated project, never into a tracked file.
    [
      "./plugins/android-push.cjs",
      {
        googleServicesFile: process.env.TELEPHONE_GOOGLE_SERVICES_JSON,
        work: process.env.TELEPHONE_PUSH_WORK,
      },
    ],
  ],
} satisfies ExpoConfig;

// Sentry's config plugin (manual Expo guide, step 2). Without org and project
// it falls back to SENTRY_ORG and SENTRY_PROJECT, which only an upload needs.
export default withSentry(config);
