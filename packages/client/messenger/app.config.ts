import type { ExpoConfig } from "expo/config";

export default {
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
    [
      "expo-build-properties",
      {
        ios: { deploymentTarget: "26.0" },
        android: {
          extraMavenRepos: [
            new URL("../../../.build/connector/maven/", import.meta.url).href,
          ],
        },
      },
    ],
  ],
} satisfies ExpoConfig;
