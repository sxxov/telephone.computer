import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TOKENS } from "../../../packages/client/messenger/src/ui/theme/tokens";

// The brand icon, adaptive icon and splash the config points Expo at (UI-11).

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);

type Splash = {
  image: string;
  imageWidth: number;
  resizeMode: string;
  backgroundColor: string;
  dark: { backgroundColor: string };
  android: { backgroundColor: string; dark: { backgroundColor: string } };
};

type BrandConfig = {
  icon?: string;
  userInterfaceStyle?: string;
  ios?: { icon?: { light?: string; dark?: string; tinted?: string } };
  android?: {
    adaptiveIcon?: {
      foregroundImage?: string;
      monochromeImage?: string;
      backgroundColor?: string;
    };
  };
  plugins?: unknown[];
};

const config = (
  (await import(join(messenger, "app.config.ts"))) as { default: BrandConfig }
).default;

function splash(): Splash {
  const plugin = config.plugins?.find(
    (entry: unknown) =>
      Array.isArray(entry) && entry[0] === "expo-splash-screen",
  );
  if (!Array.isArray(plugin)) throw new Error("No expo-splash-screen plugin");
  return plugin[1] as Splash;
}

/** A PNG's width and height from its header. */
async function pngSize(path: string): Promise<[number, number]> {
  const bytes = await readFile(join(messenger, path));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [view.getUint32(16), view.getUint32(20)];
}

test("the config carries the iOS icon with its dark and tinted variants, and the root icon", () => {
  expect(config.icon).toBe("./assets/brand/icon.png");
  expect(config.ios?.icon).toEqual({
    light: "./assets/brand/icon.png",
    dark: "./assets/brand/icon-dark.png",
    tinted: "./assets/brand/icon-tinted.png",
  });
});

test("the config carries an Android adaptive icon with a foreground, a themed layer and a light background", () => {
  expect(config.android?.adaptiveIcon).toEqual({
    foregroundImage: "./assets/brand/adaptive-foreground.png",
    monochromeImage: "./assets/brand/adaptive-monochrome.png",
    backgroundColor: "#F5FAFB",
  });
});

test("the app follows the system's light or dark appearance, which Expo otherwise pins to light", () => {
  expect(config.userInterfaceStyle).toBe("automatic");
});

test("the splash shows the mark on each platform's page colour", () => {
  const { image, imageWidth, resizeMode, backgroundColor, android } = splash();
  expect(image).toBe("./assets/brand/splash.png");
  expect(resizeMode).toBe("contain");
  expect(imageWidth).toBe(200);
  expect(backgroundColor).toBe(TOKENS.background.ios.light);
  expect(android.backgroundColor).toBe(TOKENS.background.android.light);
  expect(config.android?.adaptiveIcon?.backgroundColor).toBe(
    TOKENS.background.android.light,
  );
});

test("the splash is the page colour in dark too, so a dark cold start does not flash light", () => {
  const { dark, android } = splash();
  // The dark `background` token on each platform (iOS black, Android's dark surface).
  expect(dark.backgroundColor).toBe(TOKENS.background.ios.dark);
  expect(dark.backgroundColor).toBe(TOKENS.backgroundList.ios.dark);
  expect(android.dark.backgroundColor).toBe(TOKENS.background.android.dark);
  expect(android.dark.backgroundColor).toBe(TOKENS.backgroundList.android.dark);
  expect(dark.backgroundColor).not.toBe(splash().backgroundColor);
  expect(android.dark.backgroundColor).not.toBe(android.backgroundColor);
});

test("every image the config names exists, 1024 x 1024 and square", async () => {
  const paths = [
    config.icon,
    ...Object.values(config.ios?.icon ?? {}),
    config.android?.adaptiveIcon?.foregroundImage,
    config.android?.adaptiveIcon?.monochromeImage,
    splash().image,
  ];
  expect(paths).toHaveLength(7);
  for (const path of paths)
    expect(await pngSize(String(path)), String(path)).toEqual([1024, 1024]);
});
