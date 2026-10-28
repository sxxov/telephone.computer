import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";
import { OLD_TEAL } from "./ui-colour.support";

// The brand icon, adaptive icon and splash the config points Expo at (UI-11).

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);

type Splash = {
  image: string;
  imageWidth: number;
  resizeMode: string;
  backgroundColor: string;
  dark: { image: string; backgroundColor: string };
  android: {
    backgroundColor: string;
    dark: { image: string; backgroundColor: string };
  };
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
    backgroundColor: COLOR_ROLES.surface.screen.base.android.light,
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
  // iOS opens on Chats, the plain page; Android's page is the screen's base.
  expect(backgroundColor).toBe(COLOR_ROLES.surface.plain.ios.light);
  expect(android.backgroundColor).toBe(
    COLOR_ROLES.surface.screen.base.android.light,
  );
  expect(config.android?.adaptiveIcon?.backgroundColor).toBe(
    COLOR_ROLES.surface.screen.base.android.light,
  );
});

test("the splash is the page colour in dark too, so a dark cold start does not flash light", () => {
  const { dark, android } = splash();
  // The dark `background` token on each platform (iOS black, Android's dark surface).
  expect(dark.backgroundColor).toBe(COLOR_ROLES.surface.screen.base.ios.dark);
  expect(dark.backgroundColor).toBe(COLOR_ROLES.surface.plain.ios.dark);
  expect(android.dark.backgroundColor).toBe(
    COLOR_ROLES.surface.screen.base.android.dark,
  );
  expect(android.dark.backgroundColor).toBe(
    COLOR_ROLES.surface.plain.android.dark,
  );
  expect(dark.backgroundColor).not.toBe(splash().backgroundColor);
  expect(android.dark.backgroundColor).not.toBe(android.backgroundColor);
});

test("the splash and adaptive-icon backgrounds are the neutral page colours of the tokens, none of the old teal (C135)", () => {
  const { backgroundColor, dark, android } = splash();
  const colours = {
    iosLight: backgroundColor,
    iosDark: dark.backgroundColor,
    androidLight: android.backgroundColor,
    androidDark: android.dark.backgroundColor,
    adaptiveIcon: config.android?.adaptiveIcon?.backgroundColor,
  };
  expect(colours).toEqual({
    iosLight: COLOR_ROLES.surface.plain.ios.light,
    iosDark: COLOR_ROLES.surface.screen.base.ios.dark,
    androidLight: COLOR_ROLES.surface.screen.base.android.light,
    androidDark: COLOR_ROLES.surface.screen.base.android.dark,
    adaptiveIcon: COLOR_ROLES.surface.screen.base.android.light,
  });
  for (const colour of Object.values(colours)) {
    expect(OLD_TEAL).not.toContain(String(colour).toUpperCase());
    const channels = [1, 3, 5].map((at) =>
      Number.parseInt(String(colour).slice(at, at + 2), 16),
    );
    // A page colour is a grey (the iOS light page's blue is the system's).
    expect(Math.max(...channels) - Math.min(...channels)).toBeLessThanOrEqual(
      8,
    );
  }
});

test("the dark splash has its own image, since the mark is black and a dark page would hide it", () => {
  const { image, dark, android } = splash();
  expect(dark.image).toBe("./assets/brand/splash-dark.png");
  expect(android.dark.image).toBe(dark.image);
  expect(dark.image).not.toBe(image);
});

test("every image the config names exists, 1024 x 1024 and square", async () => {
  const paths = [
    config.icon,
    ...Object.values(config.ios?.icon ?? {}),
    config.android?.adaptiveIcon?.foregroundImage,
    config.android?.adaptiveIcon?.monochromeImage,
    splash().image,
    splash().dark.image,
    splash().android.dark.image,
  ];
  expect(paths).toHaveLength(9);
  for (const path of paths)
    expect(await pngSize(String(path)), String(path)).toEqual([1024, 1024]);
});
