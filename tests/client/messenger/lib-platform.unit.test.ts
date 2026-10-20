import { afterEach, expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The native modules the platform helpers call, replaced by recorders. The packages are the app's
// dependencies, so each is resolved from the app's own file.
const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/lib/platform/platform.ts",
    import.meta.url,
  ),
);
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

const calls: string[] = [];
const reported: unknown[] = [];
let failWith: Error | null = null;
const played =
  (name: string) =>
  async (...given: readonly unknown[]) => {
    calls.push(`${name}:${JSON.stringify(given)}`);
    if (failWith !== null) throw failWith;
  };

await mock.module(resolved("react-native"), () => ({
  Platform: { OS: "android" },
  Share: { share: played("share") },
  Linking: { openSettings: played("openSettings") },
}));
await mock.module(resolved("expo-haptics"), () => ({
  AndroidHaptics: { Long_Press: "long-press", Segment_Tick: "segment-tick" },
  ImpactFeedbackStyle: { Light: "light" },
  impactAsync: played("impact"),
  selectionAsync: played("selection"),
  performAndroidHapticsAsync: played("android-haptic"),
}));
await mock.module(resolved("expo-clipboard"), () => ({
  setStringAsync: async (text: string) => {
    calls.push(`copy:${text}`);
    if (failWith !== null) throw failWith;
    return true;
  },
}));
await mock.module(resolved("expo-sharing"), () => ({
  shareAsync: played("share-file"),
}));
await mock.module(resolved("@sentry/react-native"), () => ({
  captureException: (error: unknown) => reported.push(error),
}));

const lib = "../../../packages/client/messenger/src/lib/platform";
const { PLATFORM } = await import(`${lib}/platform`);
const { haptic } = await import(`${lib}/haptic`);
const { copyText } = await import(`${lib}/clipboard`);
const { shareFile, shareText } = await import(`${lib}/share`);
const { openSystemSettings } = await import(`${lib}/settings`);

afterEach(() => {
  calls.length = 0;
  reported.length = 0;
  failWith = null;
});

test("the platform of the build is read once from React Native", () => {
  expect(PLATFORM).toBe("android");
});

test("a haptic plays the platform's own, and the swipe tick differs by platform", async () => {
  await haptic.longPress();
  await haptic.swipeTick("android");
  await haptic.swipeTick("ios");
  await haptic.swipeTick();
  await haptic.tap();
  await haptic.selection();
  expect(calls).toEqual([
    'android-haptic:["long-press"]',
    'android-haptic:["segment-tick"]',
    'impact:["light"]',
    // With no platform named, the build's own (Android here).
    'android-haptic:["segment-tick"]',
    'impact:["light"]',
    "selection:[]",
  ]);
});

test("a haptic that fails is reported and never thrown, so the gesture it marks goes on", async () => {
  failWith = new Error("no vibrator");
  await haptic.longPress();
  expect(reported).toEqual([failWith]);
});

test("copying says whether the system took the text, and reports when it did not", async () => {
  expect(await copyText("ABCD-1234")).toBe(true);
  expect(calls).toEqual(["copy:ABCD-1234"]);
  failWith = new Error("clipboard unavailable");
  expect(await copyText("ABCD-1234")).toBe(false);
  expect(reported).toEqual([failWith]);
});

test("a text is handed to the share sheet, and a file with only the types it has", async () => {
  await shareText("https://example.test/join");
  await shareFile("file:///a.pdf", {
    mimeType: "application/pdf",
    uti: "com.adobe.pdf",
  });
  await shareFile("file:///b.bin");
  expect(calls).toEqual([
    'share:[{"message":"https://example.test/join"}]',
    'share-file:["file:///a.pdf",{"mimeType":"application/pdf","UTI":"com.adobe.pdf"}]',
    'share-file:["file:///b.bin",{}]',
  ]);
});

test("the system's settings open through the linking given, and a page that would not open is reported", async () => {
  const opened: string[] = [];
  openSystemSettings({
    openSettings: async () => {
      opened.push("settings");
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(opened).toEqual(["settings"]);
  const refused = new Error("no settings page");
  const heard: unknown[] = [];
  openSystemSettings(
    {
      openSettings: async () => {
        throw refused;
      },
    },
    (error: unknown) => heard.push(error),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(heard).toEqual([refused]);
  // With nothing given, the app's own Linking and its error report.
  failWith = new Error("still no settings page");
  openSystemSettings();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(calls).toEqual(["openSettings:[]"]);
  expect(reported).toEqual([failWith]);
});
