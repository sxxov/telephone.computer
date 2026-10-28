import { expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { COLOR_ROLES } from "../../../packages/client/messenger/src/ui/theme/colors";
import { makeTempDir } from "../../support/tmp";

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);

// The config plugins the app uses, from the app's own Expo install.
type ExpoConfig = Record<string, unknown> & { plugins?: unknown[] };
type ConfigPlugins = {
  compileModsAsync(
    config: r<ExpoConfig>,
    props: r<{
      projectRoot: string;
      platforms: string[];
      assertMissingModProviders: boolean;
    }>,
  ): Promise<ExpoConfig>;
};
const configPlugins = (await import(
  Bun.resolveSync("expo/config-plugins", messenger)
)) as ConfigPlugins;

/** The theme as Expo's template writes it: AppCompat DayNight, with no window background of its own. */
const STYLES = `<resources xmlns:tools="http://schemas.android.com/tools">
  <style name="AppTheme" parent="Theme.AppCompat.DayNight.NoActionBar">
    <item name="colorPrimary">@color/colorPrimary</item>
  </style>
</resources>
`;
const COLORS = `<resources>
  <color name="colorPrimary">#023c69</color>
</resources>
`;

/** The app's configured window background plugin, with its configured colours. */
async function configured() {
  const config = (await import(join(messenger, "app.config.ts"))) as {
    default: ExpoConfig;
  };
  const entry = config.default.plugins?.find(
    (plugin: unknown) =>
      Array.isArray(plugin) &&
      typeof plugin[0] === "string" &&
      plugin[0].includes("android-window-background"),
  );
  if (!Array.isArray(entry)) throw new Error("Window plugin not configured");
  const plugin = (await import(join(messenger, String(entry[0])))) as {
    default: (
      config: r<ExpoConfig>,
      props: r<{ light?: string; dark?: string }>,
    ) => ExpoConfig;
  };
  return {
    plugin: plugin.default,
    props: entry[1] as { light: string; dark: string },
  };
}

/** The plugin run through Expo's mod compiler on a template project. */
async function prebuildAndroid(project: string) {
  const { plugin, props } = await configured();
  const res = join(project, "android/app/src/main/res");
  await mkdir(join(res, "values"), { recursive: true });
  await writeFile(join(res, "values/styles.xml"), STYLES);
  await writeFile(join(res, "values/colors.xml"), COLORS);
  const applied = plugin(
    {
      name: "telephone.computer",
      slug: "telephone-computer",
      android: { package: "computer.telephone.messenger" },
    },
    props,
  );
  await configPlugins.compileModsAsync(applied, {
    projectRoot: project,
    platforms: ["android"],
    assertMissingModProviders: false,
  });
  const read = (path: string) => readFile(join(res, path), "utf8");
  return {
    styles: await read("values/styles.xml"),
    light: await read("values/colors.xml"),
    dark: await read("values-night/colors.xml"),
    barLight: await read("values/status_bar_bools.xml"),
    barDark: await read("values-night/status_bar_bools.xml"),
  };
}

test("the window behind the app is the page's tone in light and in dark, so a cold start or a text size change does not flash AppCompat's grey (AD5-4)", async () => {
  const project = await makeTempDir("android-window");
  try {
    const { styles, light, dark, barLight, barDark } =
      await prebuildAndroid(project);
    expect(styles).toContain(
      '<item name="android:windowBackground">@color/windowBackgroundPage</item>',
    );
    // The template's own items are left as they were.
    expect(styles).toContain('<item name="colorPrimary">');
    // The status bar's icons follow the page from the window's first frame: dark on the light page, light on the dark one.
    expect(styles).toContain(
      '<item name="android:windowLightStatusBar">@bool/windowLightStatusBarPage</item>',
    );
    expect(barLight).toContain(
      '<bool name="windowLightStatusBarPage">true</bool>',
    );
    expect(barDark).toContain(
      '<bool name="windowLightStatusBarPage">false</bool>',
    );
    const page = COLOR_ROLES.surface.screen.base.android;
    expect(light).toContain(
      `<color name="windowBackgroundPage">${page.light}</color>`,
    );
    expect(dark).toContain(
      `<color name="windowBackgroundPage">${page.dark}</color>`,
    );
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("a plugin given no colours fails the prebuild instead of writing none", async () => {
  const { plugin } = await configured();
  expect(() => plugin({ name: "a", slug: "a" }, {})).toThrow(
    "android-window-background needs a light and a dark colour",
  );
});
