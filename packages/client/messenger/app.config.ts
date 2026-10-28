import { withSentry } from "@sentry/react-native/expo.js";
import type { ExpoConfig } from "expo/config";

// Google's native sign-in returns to the iOS client id written backwards, as a
// URL scheme (C126). The client ids are public identifiers, not secrets; unset
// means the build has no Google sign-in, and the plugin still gets a scheme
// nothing returns to, because it also adds the library's CocoaPods settings.
const GOOGLE_IOS_SUFFIX = ".apps.googleusercontent.com";
const GOOGLE_SCHEME_PREFIX = "com.googleusercontent.apps.";
function googleIosUrlScheme(clientId: string | undefined): string {
  if (clientId === undefined || clientId === "")
    return `${GOOGLE_SCHEME_PREFIX}not-configured`;
  if (
    !clientId.endsWith(GOOGLE_IOS_SUFFIX) ||
    clientId.length === GOOGLE_IOS_SUFFIX.length
  )
    throw new Error(
      `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID must look like <id>${GOOGLE_IOS_SUFFIX}`,
    );
  return `${GOOGLE_SCHEME_PREFIX}${clientId.slice(0, -GOOGLE_IOS_SUFFIX.length)}`;
}

// The source apps Open in app asks about with `Linking.canOpenURL` (chat settings, NU-10), by launch scheme: iOS
// lists them in Info.plist and Android in the manifest's <queries> (plugins/android-app-queries.cjs); without them the
// system answers "not installed" even for an app that is. WhatsApp is opened through the connector module, which needs
// no scheme on iOS; on Android it is queried by package, as the pairing code's window also opens it (M11).
const SOURCE_APP_SCHEMES = ["instagram", "fb-messenger"];
const ANDROID_QUERY_PACKAGES = ["com.whatsapp"];

// Sign in with Apple needs the paid Apple Developer Program: a free Apple account (Personal Team) cannot sign its
// entitlement. A build for one (the deploy's SideStore path, deploy/checklist.md) sets EXPO_PUBLIC_APPLE_SIGN_IN=0,
// which leaves the entitlement out here and the button out of the app (src/auth/native-providers.ts).
const APPLE_SIGN_IN = process.env.EXPO_PUBLIC_APPLE_SIGN_IN !== "0";

// Each store upload needs a build number above the last one (CFBundleVersion, versionCode). The deploy passes one;
// unset keeps Expo's default of 1. Google Play's ceiling for a versionCode is 2,100,000,000.
const MAX_BUILD_NUMBER = 2_100_000_000;
function buildNumber(value: string | undefined): number | undefined {
  if (value === undefined || value === "") return undefined;
  const number = Number(value);
  if (!/^[1-9]\d*$/.test(value) || number > MAX_BUILD_NUMBER)
    throw new Error(
      `TELEPHONE_BUILD_NUMBER must be a whole number from 1 to ${MAX_BUILD_NUMBER}`,
    );
  return number;
}
const BUILD_NUMBER = buildNumber(process.env.TELEPHONE_BUILD_NUMBER);

// iOS 26 is the product floor (AGENTS.md section 6); the Live Activity's widget
// extension is built for the same version as the app.
const IOS_DEPLOYMENT_TARGET = "26.0";

// The brand icon, adaptive icon and splash image (UI-11). The PNGs are made from
// assets/brand/mark.svg by `bun run brand:icons`. The backgrounds are the
// platforms' page colours (src/ui/theme/colors.ts), so the splash hands over
// to the first screen without a flash, in light and in dark (C132): the values
// are the screen's base surface, and a test holds them equal.
const ICON = "./assets/brand/icon.png";
// The mark is black on transparency, which a dark page would hide, so the dark
// splash has its own image in the light grey of the dark app icon.
const SPLASH_DARK = "./assets/brand/splash-dark.png";
// iOS opens on Chats, the plain white page (the grouped pages' grey is for forms), so the splash is that white and the
// page comes in under it without a step through grey.
const IOS_PAGE = "#FFFFFF";
const IOS_PAGE_DARK = "#000000";
const ANDROID_PAGE = "#EEEEEE";
const ANDROID_PAGE_DARK = "#000000";

const config = {
  name: "telephone.computer",
  slug: "telephone-computer",
  version: "0.1.0",
  scheme: "telephone-computer",
  orientation: "portrait",
  // Light and dark follow the system (C132); without this Expo pins the app to light.
  userInterfaceStyle: "automatic",
  platforms: ["ios", "android"],
  icon: ICON,
  ios: {
    // iOS 26 takes a light, a dark and a tinted icon.
    icon: {
      light: ICON,
      dark: "./assets/brand/icon-dark.png",
      tinted: "./assets/brand/icon-tinted.png",
    },
    supportsTablet: false,
    bundleIdentifier: "computer.telephone.messenger",
    ...(BUILD_NUMBER === undefined
      ? {}
      : { buildNumber: String(BUILD_NUMBER) }),
    // Sign in with Apple (C126): the capability EAS enables for the app id.
    usesAppleSignIn: APPLE_SIGN_IN,
    infoPlist: { LSApplicationQueriesSchemes: SOURCE_APP_SCHEMES },
  },
  android: {
    package: "computer.telephone.messenger",
    ...(BUILD_NUMBER === undefined ? {} : { versionCode: BUILD_NUMBER }),
    adaptiveIcon: {
      foregroundImage: "./assets/brand/adaptive-foreground.png",
      monochromeImage: "./assets/brand/adaptive-monochrome.png",
      backgroundColor: ANDROID_PAGE,
    },
  },
  plugins: [
    "expo-router",
    // The splash is the mark on the platform's page colour. The image is square so
    // one width sizes the mark alike on both platforms, and it stays inside the
    // circle Android 12 and later crop the splash icon to.
    [
      "expo-splash-screen",
      {
        image: "./assets/brand/splash.png",
        imageWidth: 200,
        resizeMode: "contain",
        backgroundColor: IOS_PAGE,
        dark: { image: SPLASH_DARK, backgroundColor: IOS_PAGE_DARK },
        android: {
          backgroundColor: ANDROID_PAGE,
          dark: { image: SPLASH_DARK, backgroundColor: ANDROID_PAGE_DARK },
        },
      },
    ],
    [
      "expo-build-properties",
      {
        ios: { deploymentTarget: IOS_DEPLOYMENT_TARGET },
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
    // Attachments (M8): the system photo and document pickers copy a chosen
    // file into the app's cache and need no permission. The camera and the
    // microphone are never asked for (the picker's Android permissions are
    // blocked); the library string is shown only where a build asks for it.
    [
      "expo-image-picker",
      {
        photosPermission:
          "telephone.computer reads the photo you choose to send.",
        cameraPermission: false,
        microphonePermission: false,
      },
    ],
    "expo-document-picker",
    // Sign in with Apple (iOS only): adds its entitlement. The Apple
    // Developer account enables the capability for the app id (C126).
    ...(APPLE_SIGN_IN ? ["expo-apple-authentication"] : []),
    // Sign in with Google: the iOS URL scheme from the iOS client id. The
    // Android side needs the web client id at run time and the app's SHA-1
    // registered in Google Cloud; neither is in a tracked file.
    [
      "react-native-nitro-google-signin",
      {
        iosUrlScheme: googleIosUrlScheme(
          process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
        ),
      },
    ],
    // Native store billing (C129): StoreKit 2 on iOS, Play Billing on Android (expo-iap 5.8.2, the newest version
    // two weeks old that builds on Expo 57; it picks the store at build time, Google Play for a release build). The
    // App Store and Play products are owner inputs; the app reads their ids from the store product settings in
    // .env.example.
    "expo-iap",
    // Sending where you are asks for location only while the app is open,
    // and never in the background.
    [
      "expo-location",
      {
        locationWhenInUsePermission:
          "telephone.computer reads where you are when you choose to send your location.",
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
        isIosBackgroundLocationEnabled: false,
      },
    ],
    // The WhatsApp pairing code outside the app (M11, C127). iOS: a Live
    // Activity in a widget extension target. Android: the picture-in-picture
    // activity is in the connector module.
    [
      "./plugins/ios-pairing-live-activity.cjs",
      { deploymentTarget: IOS_DEPLOYMENT_TARGET },
    ],
    // Android 11+ package visibility for every app the app opens or asks about:
    // WhatsApp by package, Instagram and Messenger by scheme.
    [
      "./plugins/android-app-queries.cjs",
      { schemes: SOURCE_APP_SCHEMES, packages: ANDROID_QUERY_PACKAGES },
    ],
    // iOS 27: React Native starts in a window scene, as the SDK requires (DR-02).
    "./plugins/ios-scene-life-cycle.cjs",
    // Keeps Sentry's source map and debug symbol upload off (C111).
    "./plugins/sentry-upload-off.cjs",
    // Android: no cloud backup and no device transfer of the app's files (C102).
    "./plugins/android-no-backup.cjs",
    // Android: the theme's accent is the neutral, not AppCompat's teal (C135, DR-08).
    "./plugins/android-accent.cjs",
    // Android: the window behind the app is the page's tone, light and dark, not AppCompat's white and #303030 (AD5-4).
    [
      "./plugins/android-window-background.cjs",
      { light: ANDROID_PAGE, dark: ANDROID_PAGE_DARK },
    ],
    // Android: the running activity handles a text size change, so the open screen stays open (UL-64).
    "./plugins/android-font-scale.cjs",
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
